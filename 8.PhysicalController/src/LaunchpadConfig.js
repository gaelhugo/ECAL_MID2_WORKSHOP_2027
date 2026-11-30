// Palette calibrée pour le Novation Launchpad MK2 :
// - `velocity` : index officiel dans la table 128 couleurs (mode Note On / CC)
// - `rgb` : triplet matériel 6 bits (0–63 par canal) pour le mode SysEx RGB (0x0B)
export const LAUNCHPAD_COLORS = [
  { id: "orange", firebaseId: "orange", label: "Orange", velocity: 96, rgb: [63, 18, 0], hex: "#e88b35" },
  { id: "pink", firebaseId: "pink", label: "Rose", velocity: 56, rgb: [63, 10, 24], hex: "#f078a8" },
  { id: "green", firebaseId: "green", label: "Vert", velocity: 21, rgb: [8, 63, 6], hex: "#7ec96a" },
  { id: "blue", firebaseId: "blue", label: "Bleu", velocity: 41, rgb: [2, 16, 63], hex: "#3a86e8" },
  { id: "red", firebaseId: "red", label: "Rouge", velocity: 5, rgb: [63, 1, 1], hex: "#e04848" },
  { id: "white", firebaseId: "black", label: "Blanc (Black)", velocity: 3, rgb: [63, 63, 63], hex: "#f4f7fb" },
];

// Rangées 7 à 2 : les boutons ronds de droite (79, 69, 59, 49, 39, 29) définissent la scène (?color=...)
// pour la ligne de 6 boutons située à leur gauche.
export const SCENE_ROW_COLORS = {
  7: "orange", // Pad 79 -> ?color=orange
  6: "pink",   // Pad 69 -> ?color=pink
  5: "green",  // Pad 59 -> ?color=green
  4: "blue",   // Pad 49 -> ?color=blue
  3: "red",    // Pad 39 -> ?color=red
  2: "white",  // Pad 29 -> ?color=black (affiché en blanc sur les LEDs)
};

export const PLAY_ALL_CC_CODE = 104;

export const TOP_BUTTONS = [
  { code: 104, symbol: "▲", name: "Up · Play/Stop all", caption: "Play/Stop all (CC 104)" },
  { code: 105, symbol: "▼", name: "Down" },
  { code: 106, symbol: "◄", name: "Left" },
  { code: 107, symbol: "►", name: "Right" },
  { code: 108, symbol: "Session", name: "Session" },
  { code: 109, symbol: "User 1", name: "User 1" },
  { code: 110, symbol: "User 2", name: "User 2" },
  { code: 111, symbol: "Mixer", name: "Mixer" },
];

export const SCENE_LABELS = [
  "Volume",
  "Scene ?color=orange",
  "Scene ?color=pink",
  "Scene ?color=green",
  "Scene ?color=blue",
  "Scene ?color=red",
  "Scene ?color=black",
  "Record Arm",
];

export function colorIdToFirebaseId(colorId) {
  if (!colorId) return null;
  return colorId === "white" ? "black" : colorId;
}

// Convertit une couleur hexadécimale d'interface en triplet RGB 6 bits (0–63) pour LED physique.
export function hexToLaunchpadRgb(hex) {
  if (!hex) return [0, 0, 0];
  const preset = LAUNCHPAD_COLORS.find(
    (item) => item.hex.toLowerCase() === hex.toLowerCase(),
  );
  if (preset) return [...preset.rgb];

  const clean = hex.replace("#", "").trim();
  if (clean.length !== 6) return [63, 18, 0];

  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
  if ([r, g, b].some((channel) => Number.isNaN(channel))) {
    return [63, 18, 0];
  }

  // Correction gamma (~2.0) pour éviter le délavage des LEDs RGB matérielles.
  return [
    Math.min(63, Math.max(0, Math.round(Math.pow(r, 2) * 63))),
    Math.min(63, Math.max(0, Math.round(Math.pow(g, 2.2) * 63))),
    Math.min(63, Math.max(0, Math.round(Math.pow(b, 2.2) * 63))),
  ];
}

// Calcule les numéros de note des pads et boutons de scène selon la disposition active.
export default class LaunchpadConfig {
  static computePadNote(layout, visualRow, col) {
    if (layout === "drum") {
      if (col <= 4) {
        return 36 + (visualRow - 1) * 4 + (col - 1);
      }
      return 68 + (visualRow - 1) * 4 + (col - 5);
    }
    return visualRow * 10 + col;
  }

  static computeSceneNote(layout, visualRow) {
    if (layout === "drum") {
      return 100 + (8 - visualRow);
    }
    return visualRow * 10 + 9;
  }
}
