"""
Nexxau AI Detection Service - Railway
Pulls RTSP streams directly, runs YOLO, posts violations to Next.js API.
Runs 24/7 regardless of browser state.
"""

import cv2
import time
import logging
import threading
import requests
import os
import base64
import hashlib
import json
from PIL import Image as PILImage
from ultralytics import YOLO

logging.basicConfig(level=logging.INFO, format='[%(asctime)s] %(levelname)s: %(message)s')
logger = logging.getLogger(__name__)

BACKEND_URL        = os.environ.get('BACKEND_URL', 'http://localhost:3000')
SERVICE_TOKEN      = os.environ.get('INTERNAL_SERVICE_TOKEN', '')
MODEL_PATH         = os.environ.get('YOLO_MODEL', 'yolov8n.pt')
CAMERA_POLL_SEC    = int(os.environ.get('CAMERA_POLL_SEC', '60'))
FRAME_SKIP         = int(os.environ.get('FRAME_SKIP', '5'))
CONFIDENCE         = float(os.environ.get('YOLO_CONFIDENCE', '0.5'))
VIOLATION_COOLDOWN = int(os.environ.get('VIOLATION_COOLDOWN_SEC', '30'))
MAX_READ_FAILURES  = int(os.environ.get('MAX_READ_FAILURES', '10'))
RECONNECT_DELAY_SEC = int(os.environ.get('RECONNECT_DELAY_SEC', '3'))
HLS_OPEN_TIMEOUT_SEC = int(os.environ.get('HLS_OPEN_TIMEOUT_SEC', '10'))
INGEST_TRANSPORT   = os.environ.get('INGEST_TRANSPORT', 'auto').lower()

# ── Two-stage vest classification ─────────────────────────────────────────────
# The detector cannot judge vests: NO-Safety Vest scores 0.214 mAP / 0.14 recall, while
# Person scores 0.884 on the same images. "No vest" is the ABSENCE of an object, which is
# the hardest thing to ask a detector to localise, and two full training runs failed to
# move it. So when VEST_CLS_MODEL is set, vest state is decided by a binary classifier
# run on each Person crop instead: 0.926 recall / 0.934 precision on a de-leaked val set.
#
# Unset VEST_CLS_MODEL and everything behaves exactly as before — vest vtypes come from
# the detector. That is the default, so this change is inert until deliberately enabled.
VEST_CLS_PATH      = os.environ.get('VEST_CLS_MODEL', '')
VEST_CLS_THRESHOLD = float(os.environ.get('VEST_CLS_THRESHOLD', '0.70'))
VEST_CLS_MIN_PX    = int(os.environ.get('VEST_CLS_MIN_PX', '32'))
VEST_CLS_PAD       = float(os.environ.get('VEST_CLS_PAD', '0.10'))
VEST_CLS_IMGSZ     = int(os.environ.get('VEST_CLS_IMGSZ', '224'))

# Set by main(). None means two-stage is off and the detector's own vest classes are used.
VEST_CLF = None

# Stage-1 person source for the two-stage pipeline (Nov 2026).
# The PPE detector's own Person class found the subject in only 7-14% of frames on
# Luiz's test clips, while a stock COCO yolov8n found him in 83-95% of the SAME frames.
# The vest classifier is 99% correct on whatever crops it gets (286/289), so person
# recall was the whole ceiling. Set PERSON_MODEL=yolov8n.pt to take person boxes from
# COCO instead: they feed the vest classifier AND become the person_detected vtype
# (zones). Unset = exactly the old behaviour. Only active when the vest classifier is.
# Trade-off: a second inference per frame on Railway CPU.
# Analyse 1 of every N frames. Default 1 = every frame (old behaviour). A phone pushes
# ~30 fps; inferring on all of it pegged Railway at ~6 vCPU (Nov 2026) — roughly $100+/mo
# per camera. Offline scoring at 2 fps still flagged no-vest within 0.5–3.5 s, so
# VID_STRIDE=10 (≈3 fps from a 30 fps source) costs almost nothing in alert latency.
VID_STRIDE        = max(1, int(os.environ.get('VID_STRIDE', '1')))
PERSON_MODEL_NAME = os.environ.get('PERSON_MODEL', '').strip()
PERSON_CONF       = float(os.environ.get('PERSON_CONFIDENCE', '0.25'))
PERSON_DET        = None
VEST_CLF_NEG_IDX = None

# ── False-alarm guards (Dec 2026) ─────────────────────────────────────────────
# Seen in testing: a hand held near the lens was boxed as a "person" at low confidence,
# the vest classifier (correctly) found no vest in that crop, and a 94% "No Safety Vest"
# alert went out from ONE frame. Two independent guards:
#
# 1. Person gate — a box must look like a real person before anything is judged on it:
#    detector confidence >= PERSON_JUDGE_CONF, at least PERSON_MIN_H_PX tall, taller than
#    it is wide (h/w >= PERSON_MIN_ASPECT — standing/bending workers are; a hand or arm
#    across the lens is not), and not clipped by PERSON_MAX_EDGES or more frame edges
#    (default 2: a body cut off in a corner — e.g. just legs on a couch at the edge of
#    frame — can't be judged for a vest; a worker walking in from one side is judged
#    once they're in, and persistence absorbs the delay).
#    Rejected boxes are neither vest-judged nor reported as person_detected.
#
# 2. Persistence — a violation is posted only when, within the last PERSIST_WINDOW_SEC,
#    it was seen in at least PERSIST_HITS analysed frames, spread over at least
#    PERSIST_MIN_SEC, AND in at least PERSIST_MIN_RATIO of the frames analysed in that
#    window. One-frame flickers and sparse recurring misfires never alert; a worker
#    without PPE who stays in view a couple of seconds (even half-occluded) does.
#    Time-based. If frames are analysed slower than the window allows (e.g. VID_STRIDE=60
#    on a 30 fps source = one frame every ~2 s), the window stretches to fit PERSIST_HITS
#    frames — otherwise 3 sightings 2 s apart could never fit in a 4 s window and nothing
#    would ever alert.
#    Applies only to the vtypes in PERSIST_VTYPES; compliant/info vtypes post as before.
#
# Rollback: PERSIST_HITS=1, PERSIST_MIN_SEC=0, PERSIST_MIN_RATIO=0 disable 2; PERSON_JUDGE_CONF=0,
# PERSON_MIN_H_PX=0, PERSON_MIN_ASPECT=0, PERSON_MAX_EDGES=5 disable 1.
PERSON_JUDGE_CONF  = float(os.environ.get('PERSON_JUDGE_CONF', '0.50'))
PERSON_MIN_H_PX    = int(os.environ.get('PERSON_MIN_H_PX', '48'))
PERSON_MIN_ASPECT  = float(os.environ.get('PERSON_MIN_ASPECT', '0.8'))
PERSON_MAX_EDGES   = int(os.environ.get('PERSON_MAX_EDGES', '2'))
PERSON_EDGE_PX     = int(os.environ.get('PERSON_EDGE_PX', '3'))
PERSIST_HITS       = max(1, int(os.environ.get('PERSIST_HITS', '3')))
PERSIST_MIN_SEC    = float(os.environ.get('PERSIST_MIN_SEC', '2.0'))
PERSIST_WINDOW_SEC = float(os.environ.get('PERSIST_WINDOW_SEC', '4.0'))
PERSIST_MIN_RATIO  = float(os.environ.get('PERSIST_MIN_RATIO', '0.5'))
PERSIST_VTYPES     = set(
    v.strip() for v in os.environ.get(
        'PERSIST_VTYPES', 'no_helmet,no_vest,no_gloves,no_goggles,no_mask,fall_detected'
    ).split(',') if v.strip()
)


def person_box_ok(box, conf, frame_w, frame_h):
    """True if a person box is plausible enough to judge PPE on (guard 1 above)."""
    x1, y1, x2, y2 = box
    w, h = x2 - x1, y2 - y1
    if w <= 0 or h <= 0:
        return False
    if conf < PERSON_JUDGE_CONF:
        return False
    if h < PERSON_MIN_H_PX:
        return False
    if h / w < PERSON_MIN_ASPECT:
        return False
    if frame_w and frame_h:
        e = PERSON_EDGE_PX
        edges = (x1 <= e) + (y1 <= e) + (x2 >= frame_w - e) + (y2 >= frame_h - e)
        if edges >= PERSON_MAX_EDGES:
            return False
    return True


def effective_window(frame_times):
    """PERSIST_WINDOW_SEC, stretched so PERSIST_HITS analysed frames always fit in it."""
    recent = frame_times[-12:]
    if len(recent) < 2:
        return PERSIST_WINDOW_SEC
    gaps = sorted(b - a for a, b in zip(recent, recent[1:]))
    interval = gaps[len(gaps) // 2]           # median gap between analysed frames
    return max(PERSIST_WINDOW_SEC, interval * PERSIST_HITS * 1.25)


def persistence_passes(history, frame_times, vtype, now):
    """Record a sighting of vtype at time `now` and say whether it has persisted.

    history:     per-camera dict vtype -> sighting timestamps (mutated in place).
    frame_times: per-camera timestamps of every analysed frame, `now` included
                 (pruned by the caller) — the denominator for PERSIST_MIN_RATIO.
    """
    window = effective_window(frame_times)
    hits = [t for t in history.get(vtype, []) if now - t <= window]
    hits.append(now)
    history[vtype] = hits
    frames = sum(1 for t in frame_times if now - t <= window)
    ratio = len(hits) / max(frames, 1)
    return (len(hits) >= PERSIST_HITS
            and (hits[-1] - hits[0]) >= PERSIST_MIN_SEC
            and ratio >= PERSIST_MIN_RATIO)

HEADERS = {'Authorization': f'Bearer {SERVICE_TOKEN}'}

# ── Model class map ───────────────────────────────────────────────────────────
# Automatically switches between the custom PPE model (best.pt) and the base
# COCO model (yolov8n.pt) based on YOLO_MODEL env var.
#
# Custom PPE model class order (from data.yaml of ppe-vum8g dataset):
#   0: a boot       → boot           (compliant)
#   1: a glove      → glove          (compliant)
#   2: a hardhat    → helmet         (compliant)
#   3: a person     → person_detected (info)
#   4: a vest       → vest           (compliant)
#   5: no_boots     → no_boots       (violation)
#   6: no_gloves    → no_gloves      (violation)
#   7: no_hardhat   → no_helmet      (violation)
#   8: no_vest      → no_vest        (violation)

BASE_MODELS = ('yolov8n.pt', 'yolov8s.pt', 'yolov8m.pt', 'yolov8l.pt', 'yolov8x.pt')
USE_PPE_MODEL = os.environ.get('YOLO_MODEL', 'yolov8n.pt') not in BASE_MODELS

# ── Name-based class map (best_ppe_v2.pt — 14 classes) ────────────────────────
# Keyed by lowercase class name from model.names — avoids fragility of class ID
# ordering which can differ between dataset versions.
# Classes from: personal-protective-equipment-combined-model v8, 44k images.
PPE_CLASS_MAP = {
    'fall-detected':  'fall_detected',   # violation
    'gloves':         'gloves',          # compliant
    'goggles':        'goggles',         # compliant
    'hardhat':        'helmet',          # compliant
    'ladder':         'ladder',          # info
    'mask':           'mask',            # compliant
    'no-gloves':      'no_gloves',       # violation
    'no-goggles':     'no_goggles',      # violation
    'no-hardhat':     'no_helmet',       # violation
    'no-mask':        'no_mask',         # violation
    'no-safety vest': 'no_vest',         # violation
    'person':         'person_detected', # info
    'safety cone':    'safety_cone',     # info
    'safety vest':    'vest',            # compliant
}

# COCO fallback — only person class matters
COCO_CLASS_MAP = {
    0: 'person_detected',
}

VIOLATION_LABELS = {
    'fall_detected':  ('Fall Detected',  'violation'),
    'gloves':         ('Gloves ✓',       'compliant'),
    'goggles':        ('Goggles ✓',      'compliant'),
    'helmet':         ('Hardhat ✓',      'compliant'),
    'ladder':         ('Ladder',         'info'),
    'mask':           ('Mask ✓',         'compliant'),
    'no_gloves':      ('No Gloves',      'violation'),
    'no_goggles':     ('No Goggles',     'violation'),
    'no_helmet':      ('No Hardhat',     'violation'),
    'no_mask':        ('No Mask',        'violation'),
    'no_vest':        ('No Safety Vest', 'violation'),
    'person_detected':('Person',         'info'),
    'safety_cone':    ('Safety Cone',    'info'),
    'vest':           ('Safety Vest ✓',  'compliant'),
}

# Compliant/info detections — not actionable, skip posting to save noise.
# Only violations + person_detected fire alerts.
SKIP_VTYPES = {'gloves', 'goggles', 'ladder', 'mask', 'safety_cone'}
# 'helmet' and 'vest' are intentionally NOT skipped — supervisors want to see
# compliant PPE confirmations (Helmet ✓, Safety Vest ✓) in Live Detections.

cooldowns = {}
cooldown_lock = threading.Lock()

if INGEST_TRANSPORT in ('tcp', 'udp'):
    os.environ['OPENCV_FFMPEG_CAPTURE_OPTIONS'] = f'rtsp_transport;{INGEST_TRANSPORT}'

def ensure_model(path: str) -> str:
    """
    If path is a local filename that doesn't exist yet,
    check for MODEL_DOWNLOAD_URL env var and download it.
    Returns the path to use.
    """
    if os.path.exists(path):
        return path
    download_url = os.environ.get('MODEL_DOWNLOAD_URL', '')
    if not download_url:
        logger.warning(f'Model not found at {path} and MODEL_DOWNLOAD_URL not set. Falling back to yolov8n.pt')
        return 'yolov8n.pt'
    logger.info(f'Downloading model from {download_url} to {path}...')
    try:
        r = requests.get(download_url, timeout=120)
        r.raise_for_status()
        with open(path, 'wb') as f:
            f.write(r.content)
        logger.info(f'Model downloaded: {path} ({len(r.content)//1024}KB)')
        return path
    except Exception as e:
        logger.error(f'Model download failed: {e}. Falling back to yolov8n.pt')
        return 'yolov8n.pt'

def load_vest_classifier():
    """Load the vest classifier if configured. Returns (model, no_vest_index) or (None, None).

    Deliberately does NOT reuse ensure_model()'s yolov8n.pt fallback. Falling back to a
    COCO detector here would mean silently classifying every person with a model that has
    no vest concept at all — the same silent-degradation trap ensure_model() already has.
    On any failure this returns None and the service keeps using detector vest classes,
    logged loudly so it is visible in Railway startup logs.
    """
    if not VEST_CLS_PATH:
        logger.info('Vest classifier: disabled (VEST_CLS_MODEL not set) — vest vtypes come from the detector')
        return None, None
    path = VEST_CLS_PATH
    if not os.path.exists(path):
        url = os.environ.get('VEST_CLS_DOWNLOAD_URL', '')
        if not url:
            logger.error(f'Vest classifier: {path} missing and VEST_CLS_DOWNLOAD_URL unset — staying on detector vests')
            return None, None
        try:
            r = requests.get(url, timeout=120)
            r.raise_for_status()
            with open(path, 'wb') as f:
                f.write(r.content)
            logger.info(f'Vest classifier downloaded: {path} ({len(r.content)//1024}KB)')
        except Exception as e:
            logger.error(f'Vest classifier download failed: {e} — staying on detector vests')
            return None, None
    try:
        clf = YOLO(path)
        names = clf.names or {}
        neg = next((i for i, n in names.items() if str(n).lower() == 'no_vest'), None)
        if neg is None:
            logger.error(f'Vest classifier has no "no_vest" class (names={names}) — staying on detector vests')
            return None, None
        logger.info(f'Vest classifier loaded: {path} names={names} no_vest={neg} '
                    f'threshold={VEST_CLS_THRESHOLD}')
        return clf, neg
    except Exception as e:
        logger.error(f'Vest classifier load failed: {e} — staying on detector vests')
        return None, None


def classify_vest_crops(frame_bgr, person_boxes):
    """Classify each person crop as vest / no_vest.

    person_boxes: list of [x1, y1, x2, y2] in original frame pixels.
    Returns a list the same length, each entry (vtype, confidence) or None when the crop
    was too small to judge.

    Two things here must match kaggle_train_vest_cls.py exactly or accuracy silently drops:
      - PAD (0.10) and MIN_PX (32), the crop geometry the classifier was trained on.
      - COLOUR ORDER. OpenCV frames are BGR; ultralytics treats a numpy array as BGR but
        a PIL image as RGB. Training crops were PIL RGB. Passing the raw BGR numpy crop
        swaps red and blue — catastrophic for a task whose entire signal is hi-vis orange
        and yellow, and it would look like a bad model rather than a bug. Hence the
        explicit cvtColor + PIL conversion below.
    """
    if VEST_CLF is None or not person_boxes:
        return [None] * len(person_boxes)

    H, W = frame_bgr.shape[:2]
    crops, idxs = [], []
    for i, (x1, y1, x2, y2) in enumerate(person_boxes):
        bw, bh = x2 - x1, y2 - y1
        cx1 = max(0, int(x1 - VEST_CLS_PAD * bw))
        cy1 = max(0, int(y1 - VEST_CLS_PAD * bh))
        cx2 = min(W, int(x2 + VEST_CLS_PAD * bw))
        cy2 = min(H, int(y2 + VEST_CLS_PAD * bh))
        if cx2 - cx1 < VEST_CLS_MIN_PX or cy2 - cy1 < VEST_CLS_MIN_PX:
            continue
        rgb = cv2.cvtColor(frame_bgr[cy1:cy2, cx1:cx2], cv2.COLOR_BGR2RGB)
        crops.append(PILImage.fromarray(rgb))
        idxs.append(i)

    out = [None] * len(person_boxes)
    if not crops:
        return out
    try:
        # One batched call per frame, not one per person — this runs on Railway CPU.
        results = VEST_CLF.predict(source=crops, imgsz=VEST_CLS_IMGSZ, verbose=False)
        for i, res in zip(idxs, results):
            p_no_vest = float(res.probs.data[VEST_CLF_NEG_IDX])
            if p_no_vest >= VEST_CLS_THRESHOLD:
                out[i] = ('no_vest', p_no_vest)
            else:
                out[i] = ('vest', 1.0 - p_no_vest)
    except Exception as e:
        logger.warning(f'[vest-cls] inference failed, skipping vest judgement this frame: {e}')
        return [None] * len(person_boxes)
    return out


def resolve_ingest_url(camera):
    return (
        camera.get('ingestUrl') or
        camera.get('rtspUrl') or
        camera.get('hlsUrl') or
        camera.get('streamUrl') or
        ''
    )

def classify_stream_protocol(url):
    lower = (url or '').lower()
    if lower.startswith('rtsp://'):
        return 'rtsp'
    if lower.startswith('rtmp://'):
        return 'rtmp'
    if lower.startswith('http://') or lower.startswith('https://'):
        if '.m3u8' in lower:
            return 'hls'
        return 'http'
    return 'unknown'

def open_capture(url, protocol):
    if protocol in ('rtsp', 'hls', 'rtmp', 'http'):
        return cv2.VideoCapture(url, cv2.CAP_FFMPEG)
    return None

def is_on_cooldown(camera_id, vtype):
    key = f'{camera_id}:{vtype}'
    with cooldown_lock:
        last = cooldowns.get(key, 0)
        return (time.time() - last) < VIOLATION_COOLDOWN

def set_cooldown(camera_id, vtype):
    key = f'{camera_id}:{vtype}'
    with cooldown_lock:
        cooldowns[key] = time.time()

def fetch_cameras():
    try:
        r = requests.get(
            f'{BACKEND_URL}/api/cameras/list-for-detection',
            headers=HEADERS,
            timeout=10
        )
        if r.status_code == 200:
            cameras = r.json().get('cameras', [])
            logger.info(f'[api] Fetched {len(cameras)} active cameras')
            return cameras
        logger.warning(f'[api] list-for-detection returned {r.status_code}')
    except Exception as e:
        logger.error(f'[api] fetch_cameras error: {e}')
    return []

def encode_frame(frame):
    """Encode a numpy BGR frame as a base64 JPEG data URI. Returns None on failure."""
    try:
        h, w = frame.shape[:2]
        # Resize so the longest side is at most 640px — keeps payload small (~20-50KB)
        max_dim = 640
        if max(h, w) > max_dim:
            scale = max_dim / max(h, w)
            frame = cv2.resize(frame, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)
        ok, buf = cv2.imencode('.jpg', frame, [cv2.IMWRITE_JPEG_QUALITY, 80])
        if not ok:
            return None
        b64 = base64.b64encode(buf.tobytes()).decode('utf-8')
        return f'data:image/jpeg;base64,{b64}'
    except Exception as e:
        logger.warning(f'[snapshot] Frame encode failed: {e}')
        return None

def post_violations(camera_id, violations, frame_data=None, frame_size=None):
    if not violations:
        return
    try:
        payload = {'camera_id': camera_id, 'violations': violations}
        if frame_data:
            payload['frame_data'] = frame_data
        # encode_frame() downscales the snapshot to <=640px on its longest side, but the
        # bboxes above stay in ORIGINAL frame pixels. Without the source dimensions the
        # backend can't rescale them onto the stored JPEG, so the annotated snapshot in
        # alert emails would draw boxes in the wrong place (or off-image entirely).
        if frame_size:
            payload['frame_size'] = frame_size
        r = requests.post(
            f'{BACKEND_URL}/api/yolo/ingest',
            headers={**HEADERS, 'Content-Type': 'application/json'},
            json=payload,
            timeout=10  # slightly longer — payload is bigger now
        )
        if r.status_code == 200:
            logger.info(f'[ingest] camera={camera_id} violations={len(violations)} snapshot={"yes" if frame_data else "no"}')
        else:
            logger.warning(f'[ingest] {r.status_code} for camera={camera_id}')
    except Exception as e:
        logger.error(f'[ingest] post error: {e}')

def run_camera(camera, model, stop_event):
    camera_id = camera['id']
    ingest_url = resolve_ingest_url(camera)
    name      = camera.get('name', camera_id)

    if not ingest_url:
        logger.warning(f'[{name}] No ingest URL, skipping')
        return

    logger.info(f'[{name}] Starting ultralytics streaming inference: {ingest_url}')

    last_heartbeat_at: float = 0  # track per-camera, only ping when frames actually arrive
    persist_history = {}  # vtype -> recent sighting timestamps (guard 2), per camera
    persist_frames = []   # timestamps of recently analysed frames (guard 2 denominator)

    while not stop_event.is_set():
        try:
            results = model(
                source=ingest_url,
                stream=True,
                conf=CONFIDENCE,
                verbose=False,
                imgsz=640,
                vid_stride=VID_STRIDE,
            )

            for result in results:
                if stop_event.is_set():
                    break

                # Heartbeat fires only when YOLO successfully receives a frame.
                # If the camera is offline the loop never gets here, so the
                # heartbeat stops and isCameraOnline() returns false after 60s.
                now = time.time()
                if now - last_heartbeat_at >= HEARTBEAT_INTERVAL_SEC:
                    send_heartbeat([camera_id])
                    last_heartbeat_at = now

                boxes = result.boxes
                if boxes is None:
                    continue

                # Guard 2 bookkeeping: every analysed frame counts toward the ratio,
                # whether or not anything was seen in it.
                persist_frames.append(now)
                persist_frames[:] = [t for t in persist_frames if now - t <= 120]

                violations = []
                person_boxes = []          # fed to the vest classifier below
                persist_candidates = {}    # vtype -> best detection this frame (guarded vtypes)
                two_stage = VEST_CLF is not None
                person_from_coco = two_stage and PERSON_DET is not None and result.orig_img is not None
                orig_img = result.orig_img
                frame_h, frame_w = (orig_img.shape[:2] if orig_img is not None else (0, 0))

                def emit(vtype, conf, bbox):
                    """Post-now path for unguarded vtypes; guarded ones wait for persistence."""
                    if vtype in PERSIST_VTYPES:
                        best = persist_candidates.get(vtype)
                        if best is None or conf > best['confidence']:
                            persist_candidates[vtype] = {'type': vtype, 'confidence': round(conf, 3), 'bbox': bbox}
                        return
                    if is_on_cooldown(camera_id, vtype):
                        return
                    violations.append({'type': vtype, 'confidence': round(conf, 3), 'bbox': bbox})
                    set_cooldown(camera_id, vtype)

                for box in boxes:
                    class_id   = int(box.cls[0].cpu().numpy())
                    confidence = float(box.conf[0].cpu().numpy())
                    if USE_PPE_MODEL:
                        class_name = (result.names or {}).get(class_id, '').lower()
                        vtype = PPE_CLASS_MAP.get(class_name)
                    else:
                        vtype = COCO_CLASS_MAP.get(class_id)

                    if vtype is None:
                        continue
                    if vtype in SKIP_VTYPES:
                        continue

                    x1, y1, x2, y2 = box.xyxy[0].cpu().numpy().tolist()

                    # In two-stage mode the detector's own vest opinion is discarded —
                    # it is the 0.214 class this whole change exists to replace. Emitting
                    # both would produce contradictory alerts on the same person.
                    if two_stage and vtype in ('no_vest', 'vest'):
                        continue
                    # COCO supplies people when PERSON_DET is on; drop the PPE model's
                    # own (low-recall) Person boxes so we don't double-count.
                    if person_from_coco and vtype == 'person_detected':
                        continue
                    if vtype == 'person_detected':
                        # Guard 1: implausible "people" (a hand at the lens) are dropped
                        # entirely — not vest-judged, not reported.
                        if not person_box_ok([x1, y1, x2, y2], confidence, frame_w, frame_h):
                            continue
                        if two_stage:
                            person_boxes.append([x1, y1, x2, y2])

                    emit(vtype, confidence, [x1, y1, x2, y2])

                # ── Stage 1b: people from the COCO detector (PERSON_MODEL) ─────
                if person_from_coco:
                    try:
                        pr = PERSON_DET.predict(orig_img, conf=PERSON_CONF, imgsz=640,
                                                classes=[0], verbose=False)[0]
                        for pb, pc in zip(pr.boxes.xyxy.cpu().numpy().tolist(),
                                          pr.boxes.conf.cpu().numpy().tolist()):
                            if not person_box_ok(pb, float(pc), frame_w, frame_h):
                                continue
                            person_boxes.append(pb)
                            if 'person_detected' in SKIP_VTYPES:
                                continue
                            emit('person_detected', float(pc), pb)
                    except Exception as e:
                        logger.warning(f'[person-det] inference failed this frame: {e}')

                # ── Stage 2: judge vests from person crops ───────────────────
                if two_stage and person_boxes and orig_img is not None:
                    verdicts = classify_vest_crops(orig_img, person_boxes)
                    for pbox, verdict in zip(person_boxes, verdicts):
                        if verdict is None:
                            continue
                        vtype, vconf = verdict
                        if vtype in SKIP_VTYPES:
                            continue
                        emit(vtype, vconf, pbox)

                # ── Guard 2: persistence for violation vtypes ─────────────────
                # Each guarded vtype seen this frame is one sighting. Only post once it has
                # been seen PERSIST_HITS times over >= PERSIST_MIN_SEC; the cooldown then
                # stops repeats exactly as before.
                for vtype, det in persist_candidates.items():
                    if not persistence_passes(persist_history, persist_frames, vtype, now):
                        continue
                    if is_on_cooldown(camera_id, vtype):
                        continue
                    violations.append(det)
                    set_cooldown(camera_id, vtype)

                if violations:
                    # Capture the frame at moment of detection
                    orig = result.orig_img
                    frame_data = encode_frame(orig) if orig is not None else None
                    # (width, height) of the frame the bboxes were measured against.
                    frame_size = [int(orig.shape[1]), int(orig.shape[0])] if orig is not None else None
                    post_violations(camera_id, violations, frame_data, frame_size)

        except Exception as e:
            logger.error(f'[{name}] Streaming error: {e}')
            if stop_event.is_set():
                break
            logger.info(f'[{name}] Reconnecting in {RECONNECT_DELAY_SEC}s...')
            time.sleep(RECONNECT_DELAY_SEC)

    logger.info(f'[{name}] Stream closed')

HEARTBEAT_INTERVAL_SEC = int(os.environ.get('HEARTBEAT_INTERVAL_SEC', '30'))

def file_fingerprint(path):
    """(sha256 prefix, size in MB) for a weights file, or (None, None).

    The sha256 is the point: GitHub shows the same digest on the release asset page, so
    comparing the two answers "is the service actually running the weights I uploaded?"
    — which filenames and env vars cannot, given MODEL_DOWNLOAD_URL silently serves
    stale bytes when a release asset name collides.
    """
    try:
        h = hashlib.sha256()
        with open(path, 'rb') as f:
            for chunk in iter(lambda: f.read(1 << 20), b''):
                h.update(chunk)
        return h.hexdigest()[:12], round(os.path.getsize(path) / 1e6, 2)
    except Exception:
        return None, None


def build_model_info(detector, detector_path):
    """Everything needed to answer 'what is actually loaded right now?' in one dict."""
    det_sha, det_mb = file_fingerprint(detector_path)
    names = getattr(detector, 'names', {}) or {}
    info = {
        'detector': {
            'configured': MODEL_PATH,
            'loaded': detector_path,
            'sha256': det_sha,
            'size_mb': det_mb,
            'classes': len(names),
            # The silent-degradation case from CLAUDE.md: ensure_model() falls back to
            # bare COCO when the download fails, and then nothing but person_detected
            # ever fires. Surfacing it beats reading startup logs after the fact.
            'is_coco_fallback': detector_path in BASE_MODELS or len(names) < 10,
            'confidence_floor': CONFIDENCE,
            'vid_stride': VID_STRIDE,
        },
        'vest_classifier': {'active': VEST_CLF is not None},
        'person_detector': {'active': PERSON_DET is not None,
                            'model': PERSON_MODEL_NAME or None,
                            'confidence': PERSON_CONF},
        'false_alarm_guards': {
            'person_gate': {'min_conf': PERSON_JUDGE_CONF, 'min_h_px': PERSON_MIN_H_PX,
                            'min_aspect_h_over_w': PERSON_MIN_ASPECT, 'max_edges': PERSON_MAX_EDGES},
            'persistence': {'hits': PERSIST_HITS, 'min_sec': PERSIST_MIN_SEC,
                            'window_sec': PERSIST_WINDOW_SEC, 'min_ratio': PERSIST_MIN_RATIO, 'vtypes': sorted(PERSIST_VTYPES)},
        },
    }
    if VEST_CLF is not None:
        v_sha, v_mb = file_fingerprint(VEST_CLS_PATH)
        info['vest_classifier'].update({
            'loaded': VEST_CLS_PATH,
            'sha256': v_sha,
            'size_mb': v_mb,
            'threshold': VEST_CLS_THRESHOLD,
            'names': {str(k): v for k, v in (VEST_CLF.names or {}).items()},
        })
    else:
        info['vest_classifier']['source'] = 'detector classes (NO-Safety Vest, recall ~0.14)'
    return info


# Built once at startup — hashing the weights on every heartbeat would read 52MB
# off disk every 30 seconds for no reason.
MODEL_INFO = {}


def send_heartbeat(camera_ids: list[str]):
    """Ping /api/cameras/heartbeat so the dashboard shows cameras as online.

    Also carries MODEL_INFO so the app can show which weights are live without the
    detector needing an inbound HTTP server (it has none — it is a pure client).
    """
    if not camera_ids:
        return
    try:
        r = requests.post(
            f'{BACKEND_URL}/api/cameras/heartbeat',
            headers={**HEADERS, 'Content-Type': 'application/json'},
            json={'camera_ids': camera_ids, 'service': MODEL_INFO},
            timeout=5,
        )
        if r.status_code != 200:
            logger.warning(f'[heartbeat] {r.status_code}')
    except Exception as e:
        logger.warning(f'[heartbeat] error: {e}')

def send_offline_sweep():
    """Ask the app to check for cameras that stopped sending (every CAMERA_POLL_SEC).

    Per-camera heartbeats only fire while frames arrive, so if the ONLY live camera dies,
    no heartbeat reaches the app and nothing would ever mark it offline or email the site.
    This ping carries no camera ids and doesn't depend on any camera being up.
    """
    try:
        r = requests.post(
            f'{BACKEND_URL}/api/cameras/heartbeat',
            headers={**HEADERS, 'Content-Type': 'application/json'},
            json={'sweep': True, 'service': MODEL_INFO},
            timeout=10,
        )
        if r.status_code != 200:
            logger.warning(f'[sweep] {r.status_code}')
    except Exception as e:
        logger.warning(f'[sweep] error: {e}')

def main():
    logger.info('=== Nexxau Detection Service Starting ===')
    logger.info(f'Backend:    {BACKEND_URL}')
    logger.info(f'Model:      {MODEL_PATH}')
    # Logged explicitly because `conf=CONFIDENCE` is passed straight into YOLO's own
    # inference call below — if this doesn't say 0.5 (or whatever YOLO_CONFIDENCE is set
    # to on Railway), then every detection you're seeing below that number is proof the
    # env var isn't actually taking effect (stale deploy, typo, wrong service, etc.) —
    # not a model-quality problem.
    logger.info(f'Confidence: {CONFIDENCE} (env YOLO_CONFIDENCE, filters detections at the model call itself)')
    logger.info(f'Frame stride: analysing 1 of every {VID_STRIDE} frames (env VID_STRIDE)')
    logger.info(f'Person gate: conf>={PERSON_JUDGE_CONF} h>={PERSON_MIN_H_PX}px h/w>={PERSON_MIN_ASPECT} edges<{PERSON_MAX_EDGES}')
    logger.info(f'Persistence: {PERSIST_HITS} sightings over >={PERSIST_MIN_SEC}s within {PERSIST_WINDOW_SEC}s (>= {PERSIST_MIN_RATIO:.0%} of frames) for {sorted(PERSIST_VTYPES)}')

    if not SERVICE_TOKEN:
        logger.error('INTERNAL_SERVICE_TOKEN not set')
        return

    # PyTorch starts one intra-op thread per visible core. On a large Railway host that
    # means many spinning threads per frame — CPU graphs showed ~4.5 vCPU bursts for work
    # measured at ~0.45 core-seconds/frame. TORCH_THREADS caps it. Unset = PyTorch default.
    torch_threads = os.environ.get('TORCH_THREADS', '').strip()
    if torch_threads:
        try:
            import torch
            torch.set_num_threads(max(1, int(torch_threads)))
            # OpenCV (decode, resize, letterbox) keeps its own pool sized to every core;
            # with only torch capped, streaming still sat at ~3 vCPU on an 8-vCPU host.
            cv2.setNumThreads(max(1, int(torch_threads)))
            logger.info(f'Torch threads: {torch.get_num_threads()}, OpenCV threads: '
                        f'{cv2.getNumThreads()} (env TORCH_THREADS)')
        except Exception as e:
            logger.warning(f'TORCH_THREADS={torch_threads!r} not applied: {e}')

    logger.info('Loading YOLO model...')
    resolved_path = ensure_model(MODEL_PATH)
    model = YOLO(resolved_path)
    logger.info('YOLO model loaded')

    global VEST_CLF, VEST_CLF_NEG_IDX, MODEL_INFO
    VEST_CLF, VEST_CLF_NEG_IDX = load_vest_classifier()

    global PERSON_DET
    if PERSON_MODEL_NAME and VEST_CLF is not None:
        try:
            PERSON_DET = YOLO(PERSON_MODEL_NAME)   # yolov8n.pt auto-downloads from ultralytics
            logger.info(f'Person source: {PERSON_MODEL_NAME} (COCO class 0, conf>={PERSON_CONF})')
        except Exception as e:
            PERSON_DET = None
            logger.error(f'Person detector load failed: {e} — using PPE model Person boxes')
    else:
        logger.info('Person source: PPE detector Person class'
                    + (' (PERSON_MODEL set but vest classifier off — ignored)' if PERSON_MODEL_NAME else ''))
    logger.info(f'Vest source: {"two-stage classifier on Person crops" if VEST_CLF else "detector classes (NO-Safety Vest, recall ~0.14)"}')

    MODEL_INFO = build_model_info(model, resolved_path)
    logger.info(f'Model info: {json.dumps(MODEL_INFO)}')
    if MODEL_INFO['detector']['is_coco_fallback']:
        logger.error('DETECTOR IS THE COCO FALLBACK — only person_detected will ever fire')

    active_threads = {}

    while True:
        cameras = fetch_cameras()
        current_ids = {c['id'] for c in cameras}

        for cam_id in list(active_threads.keys()):
            if cam_id not in current_ids:
                logger.info(f'[main] Camera removed: {cam_id}')
                active_threads[cam_id][1].set()
                active_threads[cam_id][0].join(timeout=5)
                del active_threads[cam_id]

        for camera in cameras:
            cam_id = camera['id']
            if cam_id in active_threads:
                thread, stop_event = active_threads[cam_id]
                if thread.is_alive():
                    continue
                # Thread died — clean up so it restarts below
                logger.warning(f'[main] Thread for camera "{camera["name"]}" died, restarting')
                del active_threads[cam_id]
            stop_event = threading.Event()
            t = threading.Thread(
                target=run_camera,
                args=(camera, model, stop_event),
                daemon=True,
                name=f'cam-{cam_id[:8]}'
            )
            t.start()
            active_threads[cam_id] = (t, stop_event)
            logger.info(f'[main] Started thread for camera: {camera["name"]}')

        logger.info(f'[main] Active camera threads: {len(active_threads)}')
        send_offline_sweep()
        time.sleep(CAMERA_POLL_SEC)

if __name__ == '__main__':
    main()
