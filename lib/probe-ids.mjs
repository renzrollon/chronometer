// The probe ids, in one place that both lib/ and bin/ may import (design D17). lib/ does not import
// from bin/, so the catalog reads the readiness ids here. bin/probe.mjs switches over to these in a
// later task and keeps exporting PROBE_IDS, still the five.
//
//   PROBE_IDS            the five probes `phase-0` is gated on
//   READINESS_PROBE_IDS  probes an arm may declare: their verdict records a pass or a fail
//   BUILTIN_SKILLS       the built-in skill baseline probe

export const PROBE_IDS = Object.freeze(['exit-plan-mode', 'plugin-slash', 'superpowers-bootstrap', 'speckit-mktemp', 'interlock-chain'])
export const READINESS_PROBE_IDS = Object.freeze(['project-skill', 'openspec-chain', 'plugin-slash', 'interlock-chain'])
export const BUILTIN_SKILLS = 'builtin-skills'
