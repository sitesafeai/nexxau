/**
 * Detection Classes Configuration
 * 
 * Shared between frontend and AI service.
 * These are the objects your YOLO model will be trained to detect.
 */

export interface DetectionClass {
  id: string;
  name: string;
  category: 'ppe' | 'person' | 'equipment' | 'vehicle' | 'zone' | 'behavior';
  description: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  color: string; // For UI display
}

/**
 * Detections that confirm PPE was WORN. These can never be safety violations.
 *
 * Previously this distinction lived only in the human-readable `name`
 * ("Safety Vest ✓ (Compliant)"), so no code could act on it. A CustomRule could target
 * `vest` with severity "high", the ingest route created a HIGH alert, and the dashboard
 * listed "Safety Vest ✓" under Active Violations — a correctly-equipped worker surfaced
 * as a high-severity safety event.
 *
 * Deliberately a deny-list, not an allow-list of violations. Hazard and context classes
 * (crane, scaffolding, person_climbing, person_near_equipment, person_without_fall_harness)
 * are legitimate things to alert on at the rule's configured severity, and a class added
 * to the catalog later should default to alerting normally rather than being silently
 * clamped to LOW.
 *
 * Keep in sync with PPE_CLASS_MAP in ai-detection/railway_service.py — see CLAUDE.md.
 */
export const COMPLIANCE_PASS_CLASS_IDS = new Set<string>([
  'helmet',
  'vest',
  'gloves',
  'goggles',
  'mask',
  'person_with_fall_harness',
  'person_with_safety_boots',
]);

/** True when this detection confirms PPE was worn, i.e. it is the opposite of a violation. */
export function isCompliancePass(id: string | null | undefined): boolean {
  return !!id && COMPLIANCE_PASS_CLASS_IDS.has(id);
}

/**
 * The vtypes the production model can actually emit.
 *
 * MUST mirror PPE_CLASS_MAP in ai-detection/railway_service.py. The catalog above lists
 * 34 classes; the model emits 14. Everything else was selectable in the alert builder
 * and could never fire — a customer could save a CRITICAL "Person Without Fall Harness"
 * rule, see it listed as active, and never get an alert. On a safety product that is the
 * worst failure mode: the customer believes they are covered and nothing says otherwise.
 *
 * When a new model ships with different classes, update this and PPE_CLASS_MAP together
 * (see the class-name sync list in CLAUDE.md).
 */
export const MODEL_SUPPORTED_CLASS_IDS = new Set<string>([
  'fall_detected',
  'gloves',
  'goggles',
  'helmet',
  'ladder',
  'mask',
  'no_gloves',
  'no_goggles',
  'no_helmet',
  'no_mask',
  'no_vest',
  'person_detected',
  'safety_cone',
  'vest',
]);

/** True when the live model can emit this class, i.e. a rule targeting it can fire. */
export function isClassSupported(id: string | null | undefined): boolean {
  return !!id && MODEL_SUPPORTED_CLASS_IDS.has(id);
}

/**
 * The classes we stand behind and let customers build rules on.
 *
 * A strict subset of MODEL_SUPPORTED_CLASS_IDS. "The model can emit it" is not the same
 * as "it works": mask, gloves, goggles, ladder and cone fire on real footage but have
 * never been validated, and a noisy class makes the good ones look bad. Fall detection
 * is held back until it's tested on real footage — claiming to detect falls and missing
 * one is the worst possible failure on a safety product.
 *
 * Unlike MODEL_SUPPORTED_CLASS_IDS this is a product decision, not a mirror of the model.
 * To release a class: prove it on footage, then add it here. Existing rules on unreleased
 * classes keep firing — this only gates creating new ones.
 */
export const RELEASED_CLASS_IDS = new Set<string>([
  'no_helmet',
  'helmet',
  'no_vest',
  'vest',
  'person_detected', // needed for restricted-zone rules
]);

/** True when customers may create a rule on this class: the model emits it AND we've released it. */
export function isClassOffered(id: string | null | undefined): boolean {
  return isClassSupported(id) && RELEASED_CLASS_IDS.has(id as string);
}

export const DETECTION_CLASSES: DetectionClass[] = [
  // ========================================
  // PPE (Personal Protective Equipment)
  // ========================================
  {
    id: 'helmet',
    name: 'Helmet ✓ (Compliant)',
    category: 'ppe',
    description: 'Worker wearing hard hat — matches YOLO class "helmet". Use to log/confirm compliant PPE.',
    severity: 'low',
    color: '#10b981' // green
  },
  {
    id: 'no_helmet',
    name: 'No Helmet (Violation)',
    category: 'ppe',
    description: 'Worker NOT wearing hard hat (VIOLATION) — matches YOLO class "no_helmet"',
    severity: 'critical',
    color: '#ef4444' // red
  },
  {
    id: 'vest',
    name: 'Safety Vest ✓ (Compliant)',
    category: 'ppe',
    description: 'Worker wearing high-vis vest — matches YOLO class "vest". Use to log/confirm compliant PPE.',
    severity: 'low',
    color: '#10b981' // green
  },
  {
    id: 'no_vest',
    name: 'No Safety Vest (Violation)',
    category: 'ppe',
    description: 'Worker NOT wearing safety vest (VIOLATION) — matches YOLO class "no_vest"',
    severity: 'high',
    color: '#f59e0b' // orange
  },
  {
    id: 'gloves',
    name: 'Gloves ✓ (Compliant)',
    category: 'ppe',
    description: 'Worker wearing gloves — matches YOLO class "gloves".',
    severity: 'low',
    color: '#10b981' // green
  },
  {
    id: 'no_gloves',
    name: 'No Gloves (Violation)',
    category: 'ppe',
    description: 'Worker NOT wearing gloves (VIOLATION) — matches YOLO class "no_gloves"',
    severity: 'high',
    color: '#f59e0b' // orange
  },
  {
    id: 'goggles',
    name: 'Goggles ✓ (Compliant)',
    category: 'ppe',
    description: 'Worker wearing eye protection — matches YOLO class "goggles".',
    severity: 'low',
    color: '#10b981' // green
  },
  {
    id: 'no_goggles',
    name: 'No Goggles (Violation)',
    category: 'ppe',
    description: 'Worker NOT wearing eye protection (VIOLATION) — matches YOLO class "no_goggles"',
    severity: 'high',
    color: '#f59e0b' // orange
  },
  {
    id: 'person_with_fall_harness',
    name: 'Person With Fall Harness',
    category: 'ppe',
    description: 'Worker wearing fall protection harness',
    severity: 'low',
    color: '#10b981' // green
  },
  {
    id: 'person_without_fall_harness',
    name: 'Person Without Fall Harness',
    category: 'ppe',
    description: 'Worker at height WITHOUT fall protection (VIOLATION)',
    severity: 'critical',
    color: '#ef4444' // red
  },
  {
    id: 'person_with_safety_boots',
    name: 'Person With Safety Boots',
    category: 'ppe',
    description: 'Worker wearing steel-toe/safety boots',
    severity: 'low',
    color: '#10b981' // green
  },
  {
    id: 'no_boots',
    name: 'No Safety Boots (Violation)',
    category: 'ppe',
    description: 'Worker NOT wearing proper footwear (VIOLATION) — matches YOLO class "no_boots"',
    severity: 'medium',
    color: '#f59e0b' // orange
  },

  // ========================================
  // People & Behavior
  // ========================================
  {
    id: 'person_detected',
    name: 'Person Detected (Any)',
    category: 'person',
    description: 'Any person visible in frame — use this with the default COCO YOLO model',
    severity: 'medium',
    color: '#8b5cf6' // purple
  },
  {
    id: 'person_standing',
    name: 'Person Standing',
    category: 'person',
    description: 'Person in normal standing position',
    severity: 'low',
    color: '#3b82f6' // blue
  },
  {
    id: 'fall_detected',
    name: 'Fall Detected',
    category: 'behavior',
    description: 'Person on ground / fall incident detected — matches YOLO class "fall_detected"',
    severity: 'critical',
    color: '#ef4444' // red
  },
  {
    id: 'mask',
    name: 'Mask ✓ (Compliant)',
    category: 'ppe',
    description: 'Worker wearing face mask — matches YOLO class "mask".',
    severity: 'low',
    color: '#10b981' // green
  },
  {
    id: 'no_mask',
    name: 'No Mask (Violation)',
    category: 'ppe',
    description: 'Worker NOT wearing face mask — matches YOLO class "no_mask"',
    severity: 'medium',
    color: '#f59e0b' // orange
  },
  {
    id: 'person_climbing',
    name: 'Person Climbing',
    category: 'behavior',
    description: 'Person on ladder or elevated surface',
    severity: 'high',
    color: '#f59e0b' // orange
  },
  {
    id: 'person_running',
    name: 'Person Running',
    category: 'behavior',
    description: 'Person moving quickly (unsafe behavior)',
    severity: 'medium',
    color: '#f59e0b' // orange
  },
  {
    id: 'person_near_equipment',
    name: 'Person Near Heavy Equipment',
    category: 'behavior',
    description: 'Person too close to machinery (danger zone)',
    severity: 'high',
    color: '#ef4444' // red
  },

  // ========================================
  // Equipment & Machinery
  // ========================================
  {
    id: 'forklift',
    name: 'Forklift',
    category: 'equipment',
    description: 'Forklift vehicle',
    severity: 'medium',
    color: '#f59e0b' // orange
  },
  {
    id: 'excavator',
    name: 'Excavator',
    category: 'equipment',
    description: 'Heavy excavation equipment',
    severity: 'medium',
    color: '#f59e0b' // orange
  },
  {
    id: 'crane',
    name: 'Crane',
    category: 'equipment',
    description: 'Construction crane',
    severity: 'high',
    color: '#ef4444' // red
  },
  {
    id: 'ladder',
    name: 'Ladder',
    category: 'equipment',
    description: 'Ladder or step ladder',
    severity: 'medium',
    color: '#f59e0b' // orange
  },
  {
    id: 'scaffolding',
    name: 'Scaffolding',
    category: 'equipment',
    description: 'Scaffolding structure',
    severity: 'high',
    color: '#f59e0b' // orange
  },
  {
    id: 'power_tool',
    name: 'Power Tool',
    category: 'equipment',
    description: 'Power drill, saw, grinder, etc.',
    severity: 'medium',
    color: '#f59e0b' // orange
  },

  // ========================================
  // Vehicles
  // ========================================
  {
    id: 'truck',
    name: 'Truck',
    category: 'vehicle',
    description: 'Delivery or dump truck',
    severity: 'medium',
    color: '#f59e0b' // orange
  },
  {
    id: 'van',
    name: 'Van',
    category: 'vehicle',
    description: 'Work van or service vehicle',
    severity: 'low',
    color: '#3b82f6' // blue
  },
  {
    id: 'car',
    name: 'Car',
    category: 'vehicle',
    description: 'Passenger vehicle',
    severity: 'low',
    color: '#3b82f6' // blue
  },

  // ========================================
  // Safety Barriers & Zones
  // ========================================
  {
    id: 'safety_cone',
    name: 'Safety Cone',
    category: 'zone',
    description: 'Traffic or safety cone',
    severity: 'low',
    color: '#f59e0b' // orange
  },
  {
    id: 'barrier',
    name: 'Barrier/Fence',
    category: 'zone',
    description: 'Safety barrier or temporary fence',
    severity: 'low',
    color: '#f59e0b' // orange
  },
  {
    id: 'caution_tape',
    name: 'Caution Tape',
    category: 'zone',
    description: 'Caution or danger tape',
    severity: 'low',
    color: '#f59e0b' // orange
  },
  {
    id: 'fire_extinguisher',
    name: 'Fire Extinguisher',
    category: 'equipment',
    description: 'Fire extinguisher (safety equipment)',
    severity: 'low',
    color: '#ef4444' // red
  },
  {
    id: 'first_aid_kit',
    name: 'First Aid Kit',
    category: 'equipment',
    description: 'First aid kit or medical supplies',
    severity: 'low',
    color: '#10b981' // green
  }
];

// Helper functions
export function getDetectionClass(id: string): DetectionClass | undefined {
  return DETECTION_CLASSES.find(dc => dc.id === id);
}

export function getClassesByCategory(category: DetectionClass['category']): DetectionClass[] {
  return DETECTION_CLASSES.filter(dc => dc.category === category);
}

export function getPPEClasses(): DetectionClass[] {
  return getClassesByCategory('ppe');
}

export function getViolationClasses(): DetectionClass[] {
  return DETECTION_CLASSES.filter(dc => 
    dc.id.includes('without') || 
    dc.severity === 'critical' || 
    dc.severity === 'high'
  );
}

export function getSafetyClasses(): DetectionClass[] {
  return DETECTION_CLASSES.filter(dc => 
    dc.id.includes('with') && 
    dc.category === 'ppe'
  );
}

// Detection types for rule builder
export const DETECTION_TYPES = [
  { id: 'object_missing', name: 'Object Missing', description: 'Alert when required object is not detected' },
  { id: 'object_present', name: 'Object Present', description: 'Alert when prohibited object is detected' },
  { id: 'zone_violation', name: 'Zone Violation', description: 'Alert when person enters restricted zone' },
  { id: 'person_count', name: 'Person Count', description: 'Alert when person count exceeds threshold' },
  { id: 'proximity_violation', name: 'Proximity Violation', description: 'Alert when person too close to equipment' },
  { id: 'behavior_violation', name: 'Unsafe Behavior', description: 'Alert on dangerous behavior (running, climbing without harness)' }
];

// Notification channels a rule can use. Only list things /api/yolo/ingest actually acts on.
// "Create Alert", "Log Event" and "Dashboard Notification" used to be listed here, but ingest
// ALWAYS saves the alert, logs it and shows it in the dashboard, so those checkboxes did
// nothing (unticking "Create Alert" still created alerts). 'create_alert' is still kept in
// the rule's actions array behind the scenes for older code that expects it.
export const ALERT_ACTIONS = [
  { id: 'send_email',       name: 'Send Email',             description: 'Email the people you pick, with a snapshot of what the camera saw' },
  // SMS stays "Coming soon" until the Twilio A2P 10DLC campaign is approved. To turn it on:
  // set NEXT_PUBLIC_SMS_ENABLED=true on the Railway app service and redeploy (NEXT_PUBLIC_
  // values are baked in at build time, so a restart alone won't do it).
  { id: 'send_sms',         name: 'Send SMS',               description: 'Text alert to people on this site who turned on SMS alerts', comingSoon: process.env.NEXT_PUBLIC_SMS_ENABLED !== 'true' },
  { id: 'sound_alarm',      name: 'Sound Alarm',            description: 'Trigger audible alarm on-site', comingSoon: true },
  { id: 'capture_video',    name: 'Capture Video',          description: 'Record 30-second video clip as evidence', comingSoon: true },
];

// Severity levels
export const SEVERITY_LEVELS = [
  { id: 'low', name: 'Low', color: '#10b981', description: 'Minor issue, log for review' },
  { id: 'medium', name: 'Medium', color: '#f59e0b', description: 'Moderate concern, notify supervisor' },
  { id: 'high', name: 'High', color: '#ef4444', description: 'Serious violation, immediate notification' },
  { id: 'critical', name: 'Critical', color: '#dc2626', description: 'Life-threatening, emergency response required' }
];

