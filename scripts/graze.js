const MOD = "midi-graze-system";

/** Réglages */
Hooks.once("init", () => {
  game.settings.register(MOD, "disableNat1Fumble", {
    name: "Désactiver le fumble (1 naturel)",
    hint: "Force isFumble à false pour toutes les attaques, quel que soit le fumbleThreshold défini sur les activités.",
    scope: "world", config: true, type: Boolean, default: true
  });
  game.settings.register(MOD, "grazeWindow", {
    name: "Fenêtre d'effleurement", scope: "world", config: true, type: Number, default: 4
  });
  game.settings.register(MOD, "defensePath", {
    name: "Chemin de la Défense", scope: "world", config: true, type: String, default: "system.attributes.ac.value"
  });
  game.settings.register(MOD, "grazeMultiplier", {
    name: "Multiplicateur d'effleurement", scope: "world", config: true, type: Number, default: 0.5
  });
  game.settings.register(MOD, "markCard", {
    name: "Marquer la carte de jet", scope: "client", config: true, type: Boolean, default: true
  });
});

/** Toujours initialiser isGraze / grazeTargets */
Hooks.on("midi-qol.preCheckHits", (workflow) => {
  // init défauts (si tu ne l’as pas déjà)
  workflow.isGraze ??= false;
  workflow.grazeTargets ??= new Set();

  // ton toggle “désactiver fumble”
  const disable = game.settings.get(MOD, "disableNat1Fumble") ?? true;
  if (!disable || !workflow?.activity?.attack) return;

  // 1) neutralise la source que processAttackRoll lit
  //    -> l’activité
  try { workflow.activity.fumbleThreshold = 0; } catch (_) {}

  //    -> et l’option du d20 si elle existe déjà
  const dieTerm = workflow.attackRoll?.terms?.[0];
  if (dieTerm?.options) {
    // DnD5e stocke “criticalFailure” ici ; on le met à 0
    dieTerm.options.criticalFailure = 0;
  }

  // 2) force l’état courant (utile pour la première passe déjà calculée)
  workflow.isFumble = false;
});

/** Marquage des cibles graze (−1..−N sous Défense) et traitement comme “hit” */
const _getTargetUuid = t => (t?.document ?? t)?.uuid ?? t?.uuid;
function _getDefenseFor(target, workflow) {
  const path = game.settings.get(MOD, "defensePath");
  return foundry.utils.getProperty(target?.actor ?? {}, path) ?? 10;
}

Hooks.on("midi-qol.hitsChecked", (workflow) => {
  try {
    if (!workflow?.activity?.attack) return;
    const roll = workflow.attackTotal ?? workflow.attackRoll?.total;
    if (!Number.isFinite(roll)) return;

    const window = Number(game.settings.get(MOD, "grazeWindow")) ?? 4;
    const grazeTargets = new Set();

    for (const t of workflow.targets ?? []) {
      if (workflow.hitTargets?.has?.(t) || workflow.hitTargetsEC?.has?.(t)) continue;
      const defense = _getDefenseFor(t, workflow);
      const diff = roll - Number(defense);
      if (diff < 0 && diff >= -window) grazeTargets.add(t);
    }
    if (grazeTargets.size === 0) return;

    workflow.isGraze = true;
    workflow.grazeTargets = grazeTargets;

    // Traiter comme des touches pour déclencher le jet de dégâts
    workflow.hitTargets ??= new Set();
    for (const t of grazeTargets) {
      workflow.hitTargets.add(t);
      if (game.settings.get(MOD, "markCard")) {
        const tuid = _getTargetUuid(t);
        workflow.hitDisplayData ??= {};
        workflow.hitDisplayData[tuid] ??= {};
        Object.assign(workflow.hitDisplayData[tuid], {
          isHit: true,
          graze: true,
          hitClass: "success",
          hitSymbol: workflow.hitDisplayData[tuid].hitSymbol ?? "±"
        });
      }
    }
  } catch (err) { console.error(`${MOD} | hitsChecked`, err); }
});

/** Demi-dégâts pour les cibles “graze” */
const _state = { activeWorkflowId: null, grazeActorUuids: new Set() };
const _actorUuid = t => (t?.actor ?? t?.document?.actor)?.uuid;

Hooks.on("midi-qol.DamageRollComplete", (workflow) => {
  _state.activeWorkflowId = workflow?.id ?? null;
  _state.grazeActorUuids = new Set();
  if (workflow?.grazeTargets?.size) {
    for (const t of workflow.grazeTargets) {
      const auid = _actorUuid(t);
      if (auid) _state.grazeActorUuids.add(auid);
    }
  }
});

Hooks.on("dnd5e.calculateDamage", (actor, damages, options) => {
  if (!_state.activeWorkflowId) return true;
  const auid = actor?.uuid;
  if (!auid || !_state.grazeActorUuids.has(auid)) return true;
  const mult = Number(game.settings.get(MOD, "grazeMultiplier")) ?? 0.5;
  options.midi ??= {};
  options.midi.saveMultiplier = (options.midi.saveMultiplier ?? 1) * mult;
  options.midi.graze = true;
  return true;
});

Hooks.on("midi-qol.RollComplete", () => {
  _state.activeWorkflowId = null;
  _state.grazeActorUuids = new Set();
});
