import FirebaseConfig from "../config/firebaseConfig.js";

/**
 * Relie les rangées du Launchpad (29 à 79) aux 6 scènes de Demo via Firebase Realtime Database.
 */
export default class RemoteControl {
  constructor({ name = "ecal-mid2", onUpdate } = {}) {
    this.name = name;
    this.path = FirebaseConfig.DEFAULT_PATH; // "connections"

    // Écoute toutes les connexions en temps réel.
    this.unsubscribe = FirebaseConfig.listenToData(this.path, (data) => {
      onUpdate?.(data ?? {});
    });
  }

  send({ sceneId, target, active, date = Date.now() }) {
    if (!sceneId || !target) return;

    return FirebaseConfig.sendData(`${this.path}/${sceneId}/${target}`, {
      date,
      name: this.name,
      position: active ? "down" : "up",
      target,
    });
  }

  sendBatch(entries = []) {
    if (!Array.isArray(entries) || entries.length === 0) return;
    const updates = {};
    const now = Date.now();

    for (const entry of entries) {
      if (!entry?.sceneId || !entry?.target) continue;
      updates[`${entry.sceneId}/${entry.target}`] = {
        date: entry.date ?? now,
        name: this.name,
        position: entry.active ? "down" : "up",
        target: entry.target,
      };
    }

    if (Object.keys(updates).length === 0) return;

    if (typeof FirebaseConfig.updateData === "function") {
      return FirebaseConfig.updateData(this.path, updates);
    }

    for (const entry of entries) {
      this.send(entry);
    }
  }

  dispose() {
    this.unsubscribe?.();
  }
}
