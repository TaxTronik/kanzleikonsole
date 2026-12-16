// =============================================================================
// Kleines sRGB-Farbprofil (ICC v2, Matrix/TRC) für den OutputIntent der PDF.
// PDF/A verlangt ein eingebettetes Ausgabeprofil, sobald geräteabhängige
// Farben (DeviceRGB) verwendet werden. Das Profil wird hier erzeugt, damit
// keine fremde Profildatei mit eigener Lizenz mitgeliefert werden muss.
// Primärvalenzen und Weißpunkt: sRGB, auf D50 adaptiert; Kennlinie: sRGB-EOTF.
// =============================================================================

function ascii(text: string): number[] {
  return [...text].map((char) => char.charCodeAt(0));
}

function u32(value: number): number[] {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
}

function u16(value: number): number[] {
  return [(value >>> 8) & 0xff, value & 0xff];
}

/** s15Fixed16Number */
function fixed(value: number): number[] {
  return u32(Math.round(value * 65536) >>> 0);
}

function xyz(x: number, y: number, z: number): number[] {
  return [...ascii('XYZ '), ...u32(0), ...fixed(x), ...fixed(y), ...fixed(z)];
}

function description(text: string): number[] {
  return [
    ...ascii('desc'),
    ...u32(0),
    ...u32(text.length + 1),
    ...ascii(text),
    0,
    ...u32(0), // Unicode-Sprachcode
    ...u32(0), // Unicode-Länge
    ...u16(0), // ScriptCode
    0, // ScriptCode-Länge
    ...new Array<number>(67).fill(0),
  ];
}

function curve(): number[] {
  const count = 1024;
  const values: number[] = [];
  for (let i = 0; i < count; i++) {
    const v = i / (count - 1);
    const linear = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    values.push(...u16(Math.round(linear * 65535)));
  }
  return [...ascii('curv'), ...u32(0), ...u32(count), ...values];
}

function pad(bytes: number[]): number[] {
  const rest = bytes.length % 4;
  return rest === 0 ? bytes : [...bytes, ...new Array<number>(4 - rest).fill(0)];
}

export function srgbIccProfile(): Uint8Array {
  const trc = pad(curve());
  const blocks: Array<{ signatures: string[]; data: number[] }> = [
    { signatures: ['desc'], data: pad(description('sRGB IEC61966-2.1')) },
    {
      signatures: ['cprt'],
      data: pad([...ascii('text'), ...u32(0), ...ascii('Public Domain'), 0]),
    },
    { signatures: ['wtpt'], data: xyz(0.9642, 1.0, 0.8249) },
    { signatures: ['rXYZ'], data: xyz(0.43607, 0.22249, 0.01392) },
    { signatures: ['gXYZ'], data: xyz(0.38515, 0.71687, 0.09708) },
    { signatures: ['bXYZ'], data: xyz(0.14307, 0.06061, 0.7141) },
    { signatures: ['rTRC', 'gTRC', 'bTRC'], data: trc },
  ];
  const tagCount = blocks.reduce((count, block) => count + block.signatures.length, 0);
  const tableSize = 4 + tagCount * 12;

  const table: number[] = [...u32(tagCount)];
  const body: number[] = [];
  let offset = 128 + tableSize;
  for (const block of blocks) {
    for (const signature of block.signatures) {
      table.push(...ascii(signature), ...u32(offset), ...u32(block.data.length));
    }
    body.push(...block.data);
    offset += block.data.length;
  }

  const size = 128 + table.length + body.length;
  const header: number[] = [
    ...u32(size),
    ...u32(0), // bevorzugtes CMM
    ...u32(0x02100000), // Version 2.1
    ...ascii('mntr'),
    ...ascii('RGB '),
    ...ascii('XYZ '),
    ...u16(2026),
    ...u16(1),
    ...u16(1),
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...ascii('acsp'),
    ...u32(0), // Plattform
    ...u32(0), // Flags
    ...u32(0), // Hersteller
    ...u32(0), // Modell
    ...u32(0),
    ...u32(0), // Attribute
    ...u32(0), // Rendering Intent: perzeptiv
    ...fixed(0.9642),
    ...fixed(1.0),
    ...fixed(0.8249), // PCS-Lichtart D50
    ...u32(0), // Ersteller
    ...new Array<number>(44).fill(0),
  ];
  return Uint8Array.from([...header, ...table, ...body]);
}
