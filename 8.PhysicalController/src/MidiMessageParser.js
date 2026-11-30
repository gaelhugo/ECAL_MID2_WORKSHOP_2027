// Normalise les noms de ports Web MIDI et décode les flux d'octets MIDI entrants.
export default class MidiMessageParser {
  static normalizePortKey(rawName = "") {
    return rawName
      .trim()
      .replace(/^(?:MIDIIN|MIDIOUT)\d*\s*\((.+)\)$/i, "$1")
      .replace(/\s+(?:MIDI\s+)?(?:In|Out|Input|Output)$/i, "")
      .trim();
  }

  // Décode tous les messages MIDI (Note On, Note Off, CC) contenus dans un paquet brut.
  static parsePacket(data, portName = "") {
    const raw = Array.from(data ?? []);
    if (raw.length === 0) return [];

    const messages = [];
    let index = 0;

    while (index < raw.length) {
      const status = raw[index];

      // Ignorer les octets temps réel (0xF8 à 0xFF).
      if (status >= 0xf8) {
        index += 1;
        continue;
      }

      // Ignorer un éventuel bloc SysEx (0xF0 … 0xF7).
      if (status === 0xf0) {
        const endIdx = raw.indexOf(0xf7, index + 1);
        if (endIdx === -1) break;
        index = endIdx + 1;
        continue;
      }

      // Autres messages système (0xF1 à 0xF7) ou octet de donnée orphelin.
      if (status >= 0xf0 || status < 0x80) {
        index += 1;
        continue;
      }

      const command = status & 0xf0;
      const length = command === 0xc0 || command === 0xd0 ? 2 : 3;
      if (index + length > raw.length) break;

      const slice = raw.slice(index, index + length);
      const [, data1 = 0, data2 = 0] = slice;
      const channel = (status & 0x0f) + 1;
      index += length;

      let parsed = null;

      if (command === 0x90 && data2 > 0) {
        parsed = {
          kind: "note",
          type: "Note On",
          code: data1,
          velocity: data2,
          active: true,
          channel,
          raw: slice,
        };
      } else if (command === 0x80 || (command === 0x90 && data2 === 0)) {
        parsed = {
          kind: "note",
          type: "Note Off",
          code: data1,
          velocity: 0,
          active: false,
          channel,
          raw: slice,
        };
      } else if (command === 0xb0) {
        parsed = {
          kind: "cc",
          type: "CC",
          code: data1,
          velocity: data2,
          active: data2 > 0,
          channel,
          raw: slice,
        };
      }

      if (parsed) {
        messages.push({ ...parsed, portName });
      }
    }

    return messages;
  }
}
