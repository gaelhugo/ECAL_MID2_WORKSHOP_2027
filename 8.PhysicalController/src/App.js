import LaunchpadMidi from "./LaunchpadMidi.js";
import LaunchpadView, {
  LAUNCHPAD_COLORS,
  PLAY_ALL_CC_CODE,
  SCENE_ROW_COLORS,
  colorIdToFirebaseId,
} from "./LaunchpadView.js";
import RemoteControl from "./RemoteControl.js";

const MAX_LOG_ITEMS = 40;
const BLINK_INTERVAL_MS = 320;
const PRESETS_STORAGE_KEY = "launchpad_mk2_13_demo_presets_v2";

// Coordonne l'interface Launchpad MK2 13, le retour LED, Firebase et l'inspecteur MIDI.
export default class App {
  constructor() {
    this.editMode = false;
    this.playAllActive = false;
    this.layout = "session";
    this.activeColor = LAUNCHPAD_COLORS[0];
    this.channelsByLayout = { session: 1, drum: 6 };
    this.midiChannel = 1;
    this.logEntries = [];
    this.waveTimers = [];
    this.blinkTimers = new Map();
    this.savedBlinkBySession = new Map();
    this.remoteConnections = {};
    this.eventsAbort = new AbortController();

    const params = new URLSearchParams(window.location?.search ?? "");
    this.userName = params.get("name") || "ecal-mid2";

    this.cacheDom();
    this.view = new LaunchpadView(this.gridContainer, this.layout);
    this.midi = new LaunchpadMidi("Launchpad MK2 13");

    this.loadPresets();
    this.renderColorPalette();
    this.setupEvents();
    this.view.setCornerColor(this.activeColor.hex, false);
    this.renderActivePads();
    this.remoteControl = new RemoteControl({
      name: this.userName,
      onUpdate: (connections) => this.handleRemoteUpdate(connections),
    });
    this.midi.connect();
  }

  cacheDom() {
    this.statusPill = document.getElementById("midiStatus");
    this.statusText = document.getElementById("midiStatusText");
    this.portSelect = document.getElementById("portSelect");
    this.reconnectBtn = document.getElementById("reconnectBtn");
    this.deviceBadge = document.getElementById("deviceBadge");

    this.editModeToggle = document.getElementById("editModeToggle");
    this.editModeStateText = document.getElementById("editModeStateText");
    this.chassisElement = document.getElementById("launchpadChassis");
    this.layoutButtons = [...document.querySelectorAll("[data-layout]")];
    this.paletteContainer = document.getElementById("colorPalette");
    this.playAllToggle = document.getElementById("playAllToggle");
    this.playAllStateText = document.getElementById("playAllStateText");
    this.testWaveBtn = document.getElementById("testWaveBtn");
    this.clearPadsBtn = document.getElementById("clearPadsBtn");

    this.gridContainer = document.getElementById("launchpadGrid");

    this.lastDirection = document.getElementById("lastDirection");
    this.metricControl = document.getElementById("metricControl");
    this.metricState = document.getElementById("metricState");
    this.metricMessage = document.getElementById("metricMessage");
    this.metricVelocity = document.getElementById("metricVelocity");
    this.metricBytes = document.getElementById("metricBytes");

    this.activeCount = document.getElementById("activeCount");
    this.activePadsList = document.getElementById("activePadsList");
    this.midiLog = document.getElementById("midiLog");
    this.clearLogBtn = document.getElementById("clearLogBtn");
  }

  setActiveColor(color) {
    if (!color) return;
    this.activeColor = color;
    if (this.paletteContainer) {
      for (const child of this.paletteContainer.children) {
        const active = child.dataset.colorId === color.id;
        child.classList.toggle("is-selected", active);
        child.setAttribute("aria-checked", String(active));
      }
    }
    this.view.setCornerColor(
      color.hex,
      this.statusPill?.dataset.state === "connected",
    );
  }

  renderColorPalette() {
    const buttons = LAUNCHPAD_COLORS.map((color) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "swatch-btn";
      btn.dataset.colorId = color.id;
      btn.style.setProperty("--swatch-color", color.hex);
      btn.title = `${color.label} (vélocité ${color.velocity})`;
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-label", `${color.label} (vélocité ${color.velocity})`);
      const isSelected = color.id === this.activeColor.id;
      btn.classList.toggle("is-selected", isSelected);
      btn.setAttribute("aria-checked", String(isSelected));

      btn.addEventListener("click", () => {
        this.setActiveColor(color);

        // En mode Play, si des pads sans preset sont maintenus, mettre à jour leur couleur en direct.
        if (this.editMode) return;

        const activeNonPreset = this.view
          .getActiveControls()
          .filter((control) => !control.presetColor);

        for (const control of activeNonPreset) {
          this.view.setControlState(control.kind, control.code, {
            active: true,
            blinking: false,
            colorHex: color.hex,
            velocity: color.velocity,
            rgb: color.rgb,
          });
          this.sendControlLed(control);
        }
        if (activeNonPreset.length > 0) {
          this.renderActivePads();
        }
      });

      return btn;
    });

    this.paletteContainer.replaceChildren(...buttons);
  }

  setupEvents() {
    const { signal } = this.eventsAbort;

    this.midi.addEventListener(
      "status-change",
      (event) => this.handleMidiStatus(event.detail),
      { signal },
    );
    this.midi.addEventListener(
      "midi-message",
      (event) => this.handleHardwareMidi(event.detail),
      { signal },
    );
    this.view.addEventListener(
      "pad-pointer",
      (event) => this.handlePadPointer(event.detail),
      { signal },
    );

    this.portSelect.addEventListener(
      "change",
      () => {
        this.midi.selectDevice(this.portSelect.value);
      },
      { signal },
    );

    this.reconnectBtn.addEventListener(
      "click",
      () => {
        this.midi.connect();
      },
      { signal },
    );

    if (this.editModeToggle) {
      this.editModeToggle.addEventListener(
        "click",
        () => {
          this.setEditMode(!this.editMode);
        },
        { signal },
      );
    }

    for (const btn of this.layoutButtons) {
      btn.addEventListener(
        "click",
        () => {
          this.setLayout(btn.dataset.layout, true);
        },
        { signal },
      );
    }

    if (this.playAllToggle) {
      this.playAllToggle.addEventListener(
        "click",
        () => {
          this.togglePlayAll();
        },
        { signal },
      );
    }

    this.testWaveBtn.addEventListener(
      "click",
      () => {
        this.runLedWavePreview();
      },
      { signal },
    );

    this.clearPadsBtn.addEventListener(
      "click",
      () => {
        this.clearAllPads();
      },
      { signal },
    );

    this.clearLogBtn.addEventListener(
      "click",
      () => {
        this.logEntries = [];
        this.renderLog();
      },
      { signal },
    );
  }

  // Construit la configuration par défaut correspondant à @Demo/ :
  // - Pads 79, 69, 59, 49, 39, 29 : scènes orange, pink, green, blue, red, black (affiché en blanc)
  // - Sur chaque rangée (à gauche de 79..29) : les 6 boutons de couleur (colonnes 1 à 6), modifiables en Edit Mode.
  createSceneIndicatorsMap() {
    const map = {};
    for (const [rowStr, sceneColorId] of Object.entries(SCENE_ROW_COLORS)) {
      const row = Number(rowStr);
      map[String(row * 10 + 9)] = sceneColorId;
    }
    return map;
  }

  createDefaultPresetMap() {
    const map = this.createSceneIndicatorsMap();
    for (const rowStr of Object.keys(SCENE_ROW_COLORS)) {
      const row = Number(rowStr);
      LAUNCHPAD_COLORS.forEach((color, idx) => {
        const col = idx + 1;
        map[String(row * 10 + col)] = color.id;
      });
    }
    return map;
  }

  applyPresetMap(map) {
    const sceneDefaults = this.createSceneIndicatorsMap();
    for (const control of this.view.controls) {
      if (control.kind === "cc" && control.code === PLAY_ALL_CC_CODE) {
        this.view.setPresetColor(control.kind, control.code, null);
        continue;
      }
      const key = String(control.sessionCode);
      const colorId = sceneDefaults[key] ?? map[key];
      const preset = colorId
        ? LAUNCHPAD_COLORS.find((item) => item.id === colorId)
        : null;
      this.view.setPresetColor(control.kind, control.code, preset ?? null);
    }
  }

  loadPresets() {
    let map = null;
    try {
      const raw = window.localStorage?.getItem(PRESETS_STORAGE_KEY);
      if (raw !== null && raw !== undefined) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          map = parsed;
        }
      }
    } catch {
      // Ignore les erreurs d'accès localStorage en navigation privée ou test.
    }

    if (!map) {
      map = this.createDefaultPresetMap();
    }

    this.applyPresetMap(map);
  }

  savePresets() {
    try {
      const map = {};
      for (const control of this.view.controls) {
        if (control.presetColor && control.sessionCode != null) {
          map[String(control.sessionCode)] = control.presetColor.id;
        }
      }
      window.localStorage?.setItem(PRESETS_STORAGE_KEY, JSON.stringify(map));
    } catch {
      // Ignore les erreurs d'écriture localStorage.
    }
  }

  // Retourne l'identifiant de scène Firebase ("orange", "pink", "green", "blue", "red", "black")
  // défini par le bouton rond de droite (29, 39, 49, 59, 69, 79) de la rangée.
  getRowSceneId(visualRow) {
    if (!visualRow || visualRow < 2 || visualRow > 7) return null;
    const sceneControl = this.view.getControlBySessionCode(visualRow * 10 + 9);
    const colorId =
      sceneControl?.presetColor?.id ?? SCENE_ROW_COLORS[visualRow] ?? null;
    return colorIdToFirebaseId(colorId);
  }

  // Retourne tous les pads carrés d'une rangée ayant la couleur cible Firebase demandée.
  getRowTargetControls(visualRow, targetFirebaseId) {
    if (!visualRow || !targetFirebaseId) return [];
    return this.view.controls.filter(
      (control) =>
        control.roleLabel === "pad" &&
        control.row === visualRow &&
        control.presetColor &&
        colorIdToFirebaseId(control.presetColor.id) === targetFirebaseId,
    );
  }

  // Synchronise l'état clignotant des boutons de chaque rangée avec les données Firebase de @Demo/
  // sans jamais réinitialiser ni synchroniser de force les horloges asynchrones déjà actives.
  handleRemoteUpdate(connections = {}) {
    this.remoteConnections = connections ?? {};
    if (this.editMode) return;

    let changed = false;
    const fullCycle = BLINK_INTERVAL_MS * 2;

    for (const rowStr of Object.keys(SCENE_ROW_COLORS)) {
      const row = Number(rowStr);
      const sceneId = this.getRowSceneId(row);
      if (!sceneId) continue;

      for (const color of LAUNCHPAD_COLORS) {
        const target = colorIdToFirebaseId(color.id);
        const matchingPads = this.getRowTargetControls(row, target);
        if (matchingPads.length === 0) continue;

        const remoteEntry = this.remoteConnections?.[sceneId]?.[target];
        const shouldBlink = remoteEntry?.position === "down";
        const activePads = matchingPads.filter((control) => control.active);

        if (shouldBlink) {
          // Si au moins un pad de cette couleur sur cette rangée clignote déjà, on préserve son rythme asynchrone.
          if (activePads.length > 0) continue;

          const pad = matchingPads[0];
          const baseDate = Number.isFinite(remoteEntry?.date)
            ? remoteEntry.date
            : Date.now();
          // Décalage propre à la note si plusieurs entrées Firebase partagent le même horodatage.
          const startedAt = baseDate - ((pad.sessionCode * 73) % fullCycle);

          changed = true;
          this.view.setControlState(pad.kind, pad.code, {
            active: true,
            blinking: true,
            blinkPhaseOn: true,
          });
          this.startControlBlink(pad, startedAt);
          this.sendControlLed(pad);
        } else if (activePads.length > 0) {
          changed = true;
          for (const pad of activePads) {
            this.stopControlBlink(pad);
            this.view.setControlState(pad.kind, pad.code, {
              active: false,
              blinking: false,
              blinkPhaseOn: true,
            });
            this.sendControlLed(pad);
          }
        }
      }
    }

    if (changed) {
      this.renderActivePads();
    }
  }

  setEditMode(enabled) {
    const next = Boolean(enabled);
    if (this.editMode === next) return;

    this.editMode = next;
    if (this.editModeToggle) {
      this.editModeToggle.setAttribute("aria-checked", String(next));
    }
    if (this.editModeStateText) {
      this.editModeStateText.textContent = next ? "Edit" : "Play";
    }
    if (this.chassisElement) {
      this.chassisElement.classList.toggle("is-edit-mode", next);
    }

    this.stopWaveTimers();

    if (next) {
      // En entrant dans Edit Mode, mémoriser l'horodatage de chaque bouton actif puis afficher toutes les couleurs au fixe.
      this.savedBlinkBySession.clear();
      for (const control of this.view.getActiveControls()) {
        if (control.sessionCode != null && control.presetColor) {
          this.savedBlinkBySession.set(control.sessionCode, {
            startedAt: control.blinkStartedAt ?? Date.now(),
            colorId: control.presetColor.id,
          });
        }
      }
      this.stopAllBlinkTimers();
      this.view.clearAll({ clearPresets: false });
    } else {
      // En revenant en Play Mode, restaurer chaque bouton actif avec son décalage asynchrone d'origine.
      for (const [sessionCode, saved] of this.savedBlinkBySession.entries()) {
        const control = this.view.getControlBySessionCode(sessionCode);
        if (!control || !control.presetColor) continue;

        const sceneId =
          control.roleLabel === "pad" ? this.getRowSceneId(control.row) : null;
        const target = colorIdToFirebaseId(control.presetColor.id);
        const remotePos =
          sceneId && target
            ? this.remoteConnections?.[sceneId]?.[target]?.position
            : null;
        if (remotePos === "up") continue;

        this.view.setControlState(control.kind, control.code, {
          active: true,
          blinking: true,
          blinkPhaseOn: true,
        });
        this.startControlBlink(control, saved.startedAt);
      }
      this.savedBlinkBySession.clear();
      this.handleRemoteUpdate(this.remoteConnections);
    }

    this.syncHardwareLeds();
    this.renderActivePads();
  }

  // Démarre une horloge de clignotement propre à ce bouton en respectant son instant de départ (startedAt).
  startControlBlink(control, startedAt = Date.now()) {
    if (!control || control.sessionCode == null) return;
    this.stopControlBlink(control);

    const sessionCode = control.sessionCode;
    const origin = Number.isFinite(startedAt) ? startedAt : Date.now();
    control.blinkStartedAt = origin;

    const elapsed = Math.max(0, Date.now() - origin);
    const halfCycles = Math.floor(elapsed / BLINK_INTERVAL_MS);
    // Demi-cycle 0 (juste après l'appui sur un pad déjà allumé au fixe) : extinction immédiate puis rallumage à +320 ms.
    const initialPhaseOn = halfCycles % 2 === 1;
    const delay = BLINK_INTERVAL_MS - (elapsed % BLINK_INTERVAL_MS);

    this.view.setControlBlinkPhase(control.kind, control.code, initialPhaseOn);

    const tick = () => {
      const current = this.view.getControlBySessionCode(sessionCode);
      if (!current || !current.blinking || this.editMode) {
        this.stopControlBlink(current ?? { sessionCode });
        return;
      }
      this.view.setControlBlinkPhase(
        current.kind,
        current.code,
        !current.blinkPhaseOn,
      );
      this.sendControlLed(current);
    };

    const entry = { timeoutId: null, intervalId: null };
    entry.timeoutId = window.setTimeout(() => {
      entry.timeoutId = null;
      tick();
      const current = this.view.getControlBySessionCode(sessionCode);
      if (current && current.blinking && !this.editMode) {
        entry.intervalId = window.setInterval(tick, BLINK_INTERVAL_MS);
      }
    }, delay);

    this.blinkTimers.set(sessionCode, entry);
  }

  // Arrête uniquement l'horloge de clignotement du bouton indiqué.
  stopControlBlink(control) {
    const sessionCode = control?.sessionCode;
    if (sessionCode == null) return;
    const entry = this.blinkTimers.get(sessionCode);
    if (entry !== undefined) {
      if (entry.timeoutId !== null) window.clearTimeout(entry.timeoutId);
      if (entry.intervalId !== null) window.clearInterval(entry.intervalId);
      this.blinkTimers.delete(sessionCode);
    }
  }

  stopAllBlinkTimers() {
    for (const entry of this.blinkTimers.values()) {
      if (entry.timeoutId !== null) window.clearTimeout(entry.timeoutId);
      if (entry.intervalId !== null) window.clearInterval(entry.intervalId);
    }
    this.blinkTimers.clear();
  }

  setLayout(layout, syncHardware = false) {
    const layoutChanged = this.layout !== layout;
    if (layoutChanged) {
      this.stopWaveTimers();
      this.midi.clearAllLeds(this.view.controls, this.midiChannel);
      this.layout = layout;
      this.midiChannel = this.channelsByLayout[layout] ?? (layout === "drum" ? 6 : 1);
      this.view.setLayout(layout);
      this.renderActivePads();
    }

    for (const btn of this.layoutButtons) {
      btn.classList.toggle("is-active", btn.dataset.layout === layout);
    }

    if (syncHardware) {
      this.midi.selectHardwareLayout(layout);
    }

    if (layoutChanged || syncHardware) {
      this.syncHardwareLeds();
    }
  }

  sendControlLed(control) {
    if (!control) return [];
    const hasLight = Boolean(control.presetColor) || control.active;
    const lit = hasLight && (!control.blinking || control.blinkPhaseOn !== false);
    return this.midi.sendLed(
      control.kind,
      control.code,
      lit ? control.velocity : 0,
      this.midiChannel,
      {
        sessionCode: control.sessionCode,
        rgb: lit ? control.rgb : [0, 0, 0],
      },
    );
  }

  syncHardwareLeds() {
    this.midi.syncControls(this.view.controls, this.midiChannel);
  }

  handleMidiStatus(detail) {
    this.statusPill.dataset.state = detail.state;
    this.statusText.textContent = detail.message;

    const isConnected = detail.state === "connected";
    this.view.setCornerColor(this.activeColor.hex, isConnected);

    if (detail.selectedPortName) {
      const idMatch = detail.selectedPortName.match(/\b(\d+)\s*$/);
      this.deviceBadge.textContent = idMatch
        ? `ID ${idMatch[1]}`
        : detail.selectedPortName;
    } else {
      this.deviceBadge.textContent = "ID 13 · Sim";
    }

    // Met à jour la liste déroulante des ports MIDI détectés.
    const options = [];
    if (detail.devices.length === 0) {
      const emptyOpt = document.createElement("option");
      emptyOpt.value = "";
      emptyOpt.textContent = "Aucun port MIDI détecté";
      options.push(emptyOpt);
      this.portSelect.disabled = true;
    } else {
      this.portSelect.disabled = false;
      for (const device of detail.devices) {
        const opt = document.createElement("option");
        opt.value = device.name;
        opt.textContent = device.name;
        opt.selected = device.name === detail.selectedPortName;
        options.push(opt);
      }
    }
    this.portSelect.replaceChildren(...options);

    if (isConnected && detail.deviceChanged) {
      this.midi.selectHardwareLayout(this.layout);
      this.syncHardwareLeds();
    }
  }

  // Adapte automatiquement la disposition et le canal selon le message reçu du contrôleur.
  syncLayoutWithIncomingMessage(message) {
    if (message.kind !== "note") return;

    // Sur le Launchpad MK2, User 1 utilise les canaux 6–8 ; Session utilise le canal 1 (et User 2 les canaux 14–16).
    if (message.channel >= 6 && message.channel <= 8) {
      this.channelsByLayout.drum = message.channel;
      if (this.layout !== "drum") {
        this.setLayout("drum", false);
      } else {
        this.midiChannel = message.channel;
      }
      return;
    }

    if (message.channel === 1 || message.channel >= 14) {
      this.channelsByLayout.session = message.channel;
      const existingInSession =
        message.code >= 11 && message.code <= 89 && message.code % 10 !== 0;
      if (existingInSession) {
        if (this.layout !== "session") {
          this.setLayout("session", false);
        } else {
          this.midiChannel = message.channel;
        }
        return;
      }
    }

    const existing = this.view.getControl("note", message.code);
    if (!existing) {
      const alternate = this.layout === "session" ? "drum" : "session";
      this.channelsByLayout[alternate] = message.channel;
      this.setLayout(alternate, false);
    } else {
      this.midiChannel = message.channel;
    }
  }

  // Applique exactement le même comportement (Edit Mode / Play Mode avec presets clignotants)
  // sur la grille virtuelle et sur le Launchpad MK2 physique.
  applyControlInput(control, phase) {
    if (!control) return null;
    this.stopWaveTimers();

    // 0. Raccourci matériel et UI CC 104 : bascule globale « Play all / Stop all ».
    if (control.kind === "cc" && control.code === PLAY_ALL_CC_CODE) {
      if (phase !== "down") {
        this.sendControlLed(control);
        return null;
      }

      this.togglePlayAll();
      this.view.pulseControl(control.kind, control.code);
      const ledBytes = this.sendControlLed(control);

      return {
        active: this.playAllActive,
        stateLabel: this.playAllActive ? "PLAY ALL (ON)" : "STOP ALL (OFF)",
        velocity: control.velocity,
        ledBytes,
      };
    }

    // 1. EDIT MODE : permet de choisir librement où placer (ou retirer) chaque couleur sur la grille.
    if (this.editMode) {
      if (phase !== "down") {
        // Au relâchement physique (MIDI valeur 0), conserver la couleur statique assignée sur le contrôleur.
        this.sendControlLed(control);
        return null;
      }

      // Les pads de scène à droite (29, 39, 49, 59, 69, 79) gardent leur couleur de scène fixe
      // et permettent aussi de sélectionner directement cette couleur comme pinceau actif.
      if (control.roleLabel === "scene" && SCENE_ROW_COLORS[control.row]) {
        const sceneColorId = SCENE_ROW_COLORS[control.row];
        const sceneColor = LAUNCHPAD_COLORS.find((c) => c.id === sceneColorId);
        if (sceneColor) {
          this.setActiveColor(sceneColor);
          this.view.setPresetColor(control.kind, control.code, sceneColor);
        }
        this.view.pulseControl(control.kind, control.code);
        const ledBytes = this.sendControlLed(control);
        return {
          active: true,
          stateLabel: `COULEUR (${this.activeColor.label})`,
          velocity: this.activeColor.velocity,
          ledBytes,
        };
      }

      const previousColorId = control.presetColor?.id ?? null;
      const isSameColor = previousColorId === this.activeColor.id;
      const nextPreset = isSameColor ? null : this.activeColor;

      this.view.setPresetColor(control.kind, control.code, nextPreset);
      this.view.setControlState(control.kind, control.code, {
        active: false,
        blinking: false,
      });
      this.view.pulseControl(control.kind, control.code);

      if (!nextPreset && control.sessionCode != null) {
        this.savedBlinkBySession.delete(control.sessionCode);
      }

      // Si l'ancienne couleur sur une rangée de scène n'est plus présente sur cette rangée, relâcher l'état Firebase associé.
      if (control.roleLabel === "pad" && previousColorId) {
        const sceneId = this.getRowSceneId(control.row);
        const prevTarget = colorIdToFirebaseId(previousColorId);
        if (
          sceneId &&
          prevTarget &&
          this.getRowTargetControls(control.row, prevTarget).length === 0 &&
          this.remoteConnections?.[sceneId]?.[prevTarget]?.position === "down"
        ) {
          this.remoteControl?.send({
            sceneId,
            target: prevTarget,
            active: false,
          });
        }
      }

      const ledBytes = this.sendControlLed(control);
      this.savePresets();
      this.renderActivePads();

      return {
        active: Boolean(nextPreset),
        stateLabel: nextPreset
          ? `EDIT (${this.activeColor.label})`
          : "EDIT (Effacé)",
        velocity: nextPreset ? this.activeColor.velocity : 0,
        ledBytes,
      };
    }

    // 2. PLAY MODE sur un bouton doté d'une couleur pré-enregistrée :
    // - Les pads de scène à droite (29, 39, 49, 59, 69, 79) indiquent le paramètre ?color=... de leur ligne (et sélectionnent cette couleur).
    // - Les boutons colorés basculent leur clignotement asynchrone indépendant (fixe = toggle off, clignotant = toggle on)
    //   et synchronisent le message correspondant dans Firebase (connections/<sceneId>/<target>).
    if (control.presetColor) {
      if (phase !== "down") {
        // Au relâchement physique (MIDI valeur 0), garder la couleur fixe (si toggle off) ou le cycle clignotant (si toggle on).
        this.sendControlLed(control);
        return null;
      }

      if (control.roleLabel === "scene" && SCENE_ROW_COLORS[control.row]) {
        const sceneId = this.getRowSceneId(control.row);
        this.setActiveColor(control.presetColor);
        this.view.pulseControl(control.kind, control.code);
        const ledBytes = this.sendControlLed(control);
        return {
          active: false,
          stateLabel: sceneId ? `SCÈNE (?color=${sceneId})` : "FIXE (Scène)",
          velocity: control.presetColor.velocity,
          ledBytes,
        };
      }

      const nextBlinking = !control.active;
      const startedAt = Date.now();
      const sceneId =
        control.roleLabel === "pad" ? this.getRowSceneId(control.row) : null;
      const target = colorIdToFirebaseId(control.presetColor.id);

      this.view.setControlState(control.kind, control.code, {
        active: nextBlinking,
        blinking: nextBlinking,
        blinkPhaseOn: !nextBlinking,
      });
      this.view.pulseControl(control.kind, control.code);

      if (nextBlinking) {
        this.startControlBlink(control, startedAt);
      } else {
        control.blinkStartedAt = null;
        this.stopControlBlink(control);
      }

      if (sceneId && target) {
        const anyActiveForTarget = this.getRowTargetControls(
          control.row,
          target,
        ).some((item) => item.active);
        this.remoteControl?.send({
          sceneId,
          target,
          active: anyActiveForTarget,
          date: startedAt,
        });
      }

      const ledBytes = this.sendControlLed(control);
      this.renderActivePads();

      const routeSuffix = sceneId && target ? ` · ${sceneId} → ${target}` : "";
      return {
        active: nextBlinking,
        stateLabel: nextBlinking
          ? `BLINK (ON${routeSuffix})`
          : `FIXE (OFF${routeSuffix})`,
        velocity: control.presetColor.velocity,
        ledBytes,
      };
    }

    // 3. PLAY MODE sur un bouton sans couleur pré-enregistrée : retour lumineux momentané pendant le maintien.
    const isDown = phase === "down";
    const velocity = isDown ? this.activeColor.velocity : 0;
    const colorHex = isDown ? this.activeColor.hex : null;
    const rgb = isDown ? this.activeColor.rgb : [0, 0, 0];

    this.view.setControlState(control.kind, control.code, {
      active: isDown,
      blinking: false,
      colorHex,
      velocity,
      rgb,
    });
    if (isDown) {
      this.view.pulseControl(control.kind, control.code);
    }
    const ledBytes = this.sendControlLed(control);
    this.renderActivePads();

    return {
      active: isDown,
      velocity,
      ledBytes,
    };
  }

  // Réagit à un message MIDI envoyé par le Launchpad MK2 13 physique.
  handleHardwareMidi(message) {
    if (message.kind === "note") {
      this.syncLayoutWithIncomingMessage(message);
    }

    const control = this.view.getControl(message.kind, message.code);
    const phase = message.active ? "down" : "up";
    const result = this.applyControlInput(control, phase);

    // Au relâchement physique en Edit Mode, sur un bouton pré-coloré ou en mode Toggle,
    // la LED est réaffirmée sans écraser l'état affiché dans l'inspecteur.
    if (!message.active && !result && control) {
      return;
    }

    const activeState = result ? result.active : message.active;
    const displayType =
      message.kind === "cc"
        ? "CC"
        : activeState
          ? "Note On"
          : "Note Off";

    this.updateInspector({
      direction: "MIDI → UI",
      isIncoming: true,
      control,
      kind: message.kind,
      type: displayType,
      code: message.code,
      velocity: result ? result.velocity : message.velocity,
      active: activeState,
      stateLabel: result?.stateLabel,
      channel: message.channel,
      raw: message.raw,
    });
  }

  // Réagit à un clic / maintien souris ou clavier sur un pad de l'interface web.
  handlePadPointer({ control, phase }) {
    const result = this.applyControlInput(control, phase);
    if (!result) return;

    this.updateInspector({
      direction: "UI → MIDI",
      isIncoming: false,
      control,
      kind: control.kind,
      type: control.kind === "cc" ? "CC" : result.active ? "Note On" : "Note Off",
      code: control.code,
      velocity: result.velocity,
      active: result.active,
      stateLabel: result.stateLabel,
      channel: this.midiChannel,
      raw: result.ledBytes,
    });
  }

  // Affiche une courte vague lumineuse pour tester d'un clic l'écran et le Launchpad MK2 13.
  runLedWavePreview() {
    this.stopWaveTimers();
    this.stopAllBlinkTimers();
    const paletteCycle = LAUNCHPAD_COLORS.slice(0, 6);

    for (let step = 0; step < 8; step++) {
      const visualRow = 8 - step;
      const color = paletteCycle[step % paletteCycle.length];

      const onTimer = window.setTimeout(() => {
        for (let col = 1; col <= 8; col++) {
          const code = this.view.computePadNote(visualRow, col);
          const control = this.view.setControlState("note", code, {
            active: true,
            colorHex: color.hex,
            velocity: color.velocity,
            rgb: color.rgb,
          });
          this.sendControlLed(control);
        }
        this.renderActivePads();
      }, step * 65);

      const offTimer = window.setTimeout(() => {
        for (let col = 1; col <= 8; col++) {
          const code = this.view.computePadNote(visualRow, col);
          const control = this.view.setControlState("note", code, {
            active: false,
            velocity: 0,
            rgb: [0, 0, 0],
          });
          this.sendControlLed(control);
        }
        this.renderActivePads();
      }, step * 65 + 280);

      this.waveTimers.push(onTimer, offTimer);
    }
  }

  stopWaveTimers() {
    for (const timer of this.waveTimers) {
      window.clearTimeout(timer);
    }
    this.waveTimers = [];
  }

  // Retourne tous les boutons pré-colorés pouvant clignoter (hors témoins de scène fixes 29..79 et CC 104).
  getPlayablePresetControls() {
    return this.view
      .getPresetControls()
      .filter(
        (control) =>
          !(control.kind === "cc" && control.code === PLAY_ALL_CC_CODE) &&
          !(control.roleLabel === "scene" && SCENE_ROW_COLORS[control.row]),
      );
  }

  // Synchronise l'état visuel, ARIA et LED matérielle du bouton bascule « Play all / Stop all » (UI + CC 104).
  syncPlayAllToggle() {
    const playableControls = this.getPlayablePresetControls();
    const activePlayable = playableControls.filter((control) => control.active);

    if (this.editMode || activePlayable.length === 0) {
      this.playAllActive = false;
    } else if (
      playableControls.length > 0 &&
      activePlayable.length === playableControls.length
    ) {
      this.playAllActive = true;
    }

    if (this.playAllToggle) {
      this.playAllToggle.setAttribute("aria-pressed", String(this.playAllActive));
      this.playAllToggle.classList.toggle("is-active", this.playAllActive);
    }
    if (this.playAllStateText) {
      this.playAllStateText.textContent = this.playAllActive
        ? "Stop all"
        : "Play all";
    }

    const ccControl = this.view.getControl("cc", PLAY_ALL_CC_CODE);
    if (ccControl) {
      const playAllColor =
        LAUNCHPAD_COLORS.find((color) => color.id === "green") ??
        this.activeColor;
      const wasActive = ccControl.active;
      this.view.setControlState("cc", PLAY_ALL_CC_CODE, {
        active: this.playAllActive,
        blinking: false,
        colorHex: this.playAllActive ? playAllColor.hex : null,
        velocity: this.playAllActive ? playAllColor.velocity : 0,
        rgb: this.playAllActive ? playAllColor.rgb : [0, 0, 0],
      });
      if (wasActive !== this.playAllActive) {
        this.sendControlLed(ccControl);
      }
    }
  }

  togglePlayAll() {
    this.setPlayAll(!this.playAllActive);
  }

  // Lance ou arrête le clignotement asynchrone et l'état Firebase de tous les boutons pré-colorés.
  setPlayAll(shouldPlay) {
    const next = Boolean(shouldPlay);
    this.stopWaveTimers();

    if (next) {
      if (this.editMode) {
        this.setEditMode(false);
      }

      let playableControls = this.getPlayablePresetControls();
      if (playableControls.length === 0) {
        this.applyPresetMap(this.createDefaultPresetMap());
        this.savePresets();
        playableControls = this.getPlayablePresetControls();
      }

      const baseDate = Date.now();
      const fullCycle = BLINK_INTERVAL_MS * 2;
      const batchEntries = [];
      const seenSceneTargets = new Set();

      for (const control of playableControls) {
        if (!control.active || !control.blinking) {
          const startedAt = baseDate - ((control.sessionCode * 73) % fullCycle);
          this.view.setControlState(control.kind, control.code, {
            active: true,
            blinking: true,
            blinkPhaseOn: true,
          });
          this.startControlBlink(control, startedAt);
        }

        if (control.roleLabel === "pad" && control.presetColor) {
          const sceneId = this.getRowSceneId(control.row);
          const target = colorIdToFirebaseId(control.presetColor.id);
          const key = `${sceneId}:${target}`;
          if (sceneId && target && !seenSceneTargets.has(key)) {
            seenSceneTargets.add(key);
            if (!this.remoteConnections[sceneId]) {
              this.remoteConnections[sceneId] = {};
            }
            this.remoteConnections[sceneId][target] = {
              date: baseDate,
              name: this.userName,
              position: "down",
              target,
            };
            batchEntries.push({
              sceneId,
              target,
              active: true,
              date: baseDate,
            });
          }
        }
      }

      this.playAllActive = playableControls.length > 0;
      this.remoteControl?.sendBatch(batchEntries);
      this.renderActivePads();
      this.syncHardwareLeds();
      return;
    }

    // Stop all : arrête tous les clignotements tout en conservant les couleurs fixes sur la grille.
    this.stopAllBlinkTimers();
    this.savedBlinkBySession.clear();
    this.playAllActive = false;

    const stopDate = Date.now();
    const batchEntries = [];
    const seenSceneTargets = new Set();

    for (const rowStr of Object.keys(SCENE_ROW_COLORS)) {
      const row = Number(rowStr);
      const sceneId = this.getRowSceneId(row);
      if (!sceneId) continue;

      for (const color of LAUNCHPAD_COLORS) {
        const target = colorIdToFirebaseId(color.id);
        const key = `${sceneId}:${target}`;
        if (!target || seenSceneTargets.has(key)) continue;

        const matchingPads = this.getRowTargetControls(row, target);
        const isLocalActive = matchingPads.some((control) => control.active);
        const isRemoteDown =
          this.remoteConnections?.[sceneId]?.[target]?.position === "down";

        if (isLocalActive || isRemoteDown) {
          seenSceneTargets.add(key);
          if (!this.remoteConnections[sceneId]) {
            this.remoteConnections[sceneId] = {};
          }
          this.remoteConnections[sceneId][target] = {
            date: stopDate,
            name: this.userName,
            position: "up",
            target,
          };
          batchEntries.push({
            sceneId,
            target,
            active: false,
            date: stopDate,
          });
        }
      }
    }

    this.view.clearAll({ clearPresets: false });
    this.remoteControl?.sendBatch(batchEntries);
    this.renderActivePads();
    this.syncHardwareLeds();
  }

  clearAllPads() {
    this.stopWaveTimers();
    this.stopAllBlinkTimers();
    this.savedBlinkBySession.clear();

    const editablePresets = this.getPlayablePresetControls();

    if (this.editMode) {
      // En Edit Mode : si des couleurs éditables sont présentes, on les efface (tout en gardant les 6 témoins de scène 29..79) ;
      // si la grille est déjà vide, on restaure la grille Demo 6×6 par défaut.
      if (editablePresets.length > 0) {
        this.view.clearAll({ clearPresets: true, preserveScenePresets: true });
      } else {
        this.applyPresetMap(this.createDefaultPresetMap());
      }
      this.savePresets();
      this.syncHardwareLeds();
      this.renderActivePads();
      return;
    }

    const activeControls = this.view.getActiveControls();
    if (activeControls.length > 0) {
      // En Play Mode avec des boutons en train de clignoter : arrêter tous les clignotements et envoyer "up" dans Firebase.
      this.setPlayAll(false);
      return;
    }

    // En Play Mode lorsque rien ne clignote : effacer les pads éditables (en conservant les témoins de scène 29..79).
    this.view.clearAll({ clearPresets: true, preserveScenePresets: true });
    this.savePresets();
    this.syncHardwareLeds();
    this.renderActivePads();
  }

  // Met à jour les cartes de télémétrie et ajoute une entrée au journal MIDI.
  updateInspector(entry) {
    const label = entry.control
      ? entry.control.roleLabel === "pad"
        ? `Pad (${entry.control.row}, ${entry.control.col})`
        : entry.control.caption || entry.control.primaryText
      : entry.kind === "cc"
        ? `CC ${entry.code}`
        : `Note ${entry.code}`;

    const isIncoming = entry.isIncoming ?? entry.direction === "IN";
    this.lastDirection.textContent = entry.direction;
    this.lastDirection.className = isIncoming ? "badge badge-in" : "badge badge-out";

    this.metricControl.textContent = label;
    this.metricState.textContent =
      entry.stateLabel ?? (entry.active ? "DOWN (Actif)" : "UP (Relâché)");
    this.metricState.dataset.active = String(entry.active);
    this.metricMessage.textContent = `${entry.type} · ${entry.kind === "cc" ? "CC" : "Note"} ${entry.code} (Ch ${entry.channel})`;
    this.metricVelocity.textContent = String(entry.velocity);

    const decBytes = entry.raw.join(", ");
    const hexBytes = entry.raw
      .map((byte) => `0x${byte.toString(16).toUpperCase().padStart(2, "0")}`)
      .join(" ");
    this.metricBytes.textContent = `[${decBytes}]  ·  ${hexBytes}`;

    const time = new Date().toLocaleTimeString("fr-FR", {
      hour12: false,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });

    this.logEntries.unshift({
      time,
      isIncoming,
      summary: `${label} · ${entry.type} ${entry.code}`,
      velocity: `vel ${entry.velocity}`,
      hex: hexBytes,
      active: entry.active,
    });

    if (this.logEntries.length > MAX_LOG_ITEMS) {
      this.logEntries.length = MAX_LOG_ITEMS;
    }

    this.renderLog();
  }

  renderActivePads() {
    this.syncPlayAllToggle();
    const activeControls = this.view.getActiveControls();
    const presetControls = this.view.getPresetControls();
    const count = activeControls.length;
    this.activeCount.textContent =
      count <= 1 ? `${count} actif` : `${count} actifs`;

    if (count === 0) {
      const empty = document.createElement("span");
      empty.className = "empty-note";
      empty.textContent =
        presetControls.length > 0
          ? `${presetControls.length} bouton(s) pré-coloré(s) au fixe (Toggle OFF).`
          : "Aucun pad maintenu ou verrouillé.";
      this.activePadsList.replaceChildren(empty);
      return;
    }

    const chips = activeControls.map((control) => {
      const chip = document.createElement("span");
      chip.className = "active-chip";
      chip.style.setProperty("--chip-color", control.colorHex ?? "#e88b35");
      chip.textContent =
        control.kind === "cc" ? `CC ${control.code}` : `Note ${control.code}`;
      return chip;
    });

    this.activePadsList.replaceChildren(...chips);
  }

  renderLog() {
    if (this.logEntries.length === 0) {
      const li = document.createElement("li");
      li.className = "log-empty";
      li.textContent = "En attente de messages MIDI…";
      this.midiLog.replaceChildren(li);
      return;
    }

    const items = this.logEntries.map((item) => {
      const li = document.createElement("li");
      li.className = "log-row";
      li.dataset.active = String(item.active);

      const timeSpan = document.createElement("span");
      timeSpan.className = "log-time";
      timeSpan.textContent = item.time;

      const dirSpan = document.createElement("span");
      dirSpan.className = `log-dir ${item.isIncoming ? "is-in" : "is-out"}`;
      dirSpan.textContent = item.isIncoming ? "IN" : "OUT";

      const textSpan = document.createElement("span");
      textSpan.className = "log-summary";
      textSpan.textContent = `${item.summary} (${item.velocity})`;

      const codeEl = document.createElement("code");
      codeEl.className = "log-bytes";
      codeEl.textContent = item.hex;

      li.append(timeSpan, dirSpan, textSpan, codeEl);
      return li;
    });

    this.midiLog.replaceChildren(...items);
  }

  dispose() {
    this.stopWaveTimers();
    this.stopAllBlinkTimers();
    this.eventsAbort.abort();
    this.remoteControl?.dispose();
    this.midi.clearAllLeds(this.view.controls, this.midiChannel);
    this.midi.dispose();
    this.view.dispose();
  }
}
