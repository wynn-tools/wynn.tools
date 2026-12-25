import type { Block, IdentificationDataBlock } from './decode'
import { describe, expect, it } from 'vitest'
import { DataBlockId, decodeBlocks, decodeString, parseIdString } from './decode'

describe('decodeString (PUA → bytes)', () => {
  it('throws on a non-PUA character', () => {
    expect(() => decodeString('A')).toThrow(/invalid codepoint/i)
  })

  it('decodes the prompt example into a non-empty byte array', () => {
    const bytes = decodeString('󰀀󰄀󰉗󶅲󷀀󰌉󰁅󴬑󴼢󵠘󷀙󴤗󴘄󷕑󷸦󶔄󰌀󰔃\u{10FFFE}')
    expect(bytes.length).toBeGreaterThan(0)
    expect(bytes[0]).toBe(0x00) // StartData
  })
})

describe('parseIdString', () => {
  it('throws on truncated input (no EndData)', () => {
    // StartData(0,version=0), TypeData(1,0) — no end byte after that
    const truncated = '\u{F0000}\u{F0100}'
    expect(() => parseIdString(truncated)).toThrow(/unexpected end/i)
  })

  it('parses the prompt example end-to-end', () => {
    const blocks = parseIdString('󰀀󰄀󰉗󶅲󷀀󰌉󰁅󴬑󴼢󵠘󷀙󴤗󴘄󷕑󷸦󶔄󰌀󰔃\u{10FFFE}')
    expect(blocks[0].name).toBe('StartData')
    expect(blocks.at(-1)!.name).toBe('EndData')
    const nameBlock = blocks.find(b => b.name === 'NameData')
    expect(nameBlock).toBeDefined()
  })
})

describe('decodeBlocks blocks', () => {
  const example = '󰀀󰄀󰉗󶅲󷀀󰌉󰁅󴬑󴼢󵠘󷀙󴤗󴘄󷕑󷸦󶔄󰌀󰔃\u{10FFFE}'
  const blocks = parseIdString(example)

  it('has IdentificationData with at least one entry', () => {
    const ident = blocks.find(b => b.name === 'IdentificationData')
    expect(ident).toBeDefined()
    if (ident && ident.name === 'IdentificationData') {
      expect(ident.layout).toBe('legacy')
      expect(ident.identifications.length).toBeGreaterThan(0)
      for (const i of ident.identifications)
        expect(typeof i.value).toBe('number')
    }
  })

  it('preserves end-of-stream block ordering', () => {
    expect(blocks[0].id).toBe(DataBlockId.StartData)
    expect(blocks[blocks.length - 1].id).toBe(DataBlockId.EndData)
  })
})

describe('decodeBlocks v3 layout (Wynntils PR #4265)', () => {
  const findIdent = (bs: Block[]) => bs.find((b): b is IdentificationDataBlock => b.name === 'IdentificationData')!

  it('decodes a v3 string to its displayed values', () => {
    // The same Warp as the legacy example, shared by a current Wynntils.
    const blocks = parseIdString('\u{F0002}\u{F0100}\u{F0257}\u{F6172}\u{F7000}\u{F0309}\u{F0045}\u{FDA01}\u{F041E}\u{F1152}\u{F0411}\u{F2247}\u{F041A}\u{F18D7}\u{F0104}\u{F1F19}\u{FF10A}\u{F0419}\u{F1729}\u{F0423}\u{F0420}\u{F0418}\u{F51C6}\u{F0304}\u{F1F26}\u{FD803}\u{F0410}\u{F0403}\u{F0005}\u{F0206}\u{F0100}\u{F9EE6}\u{F09FF}')
    expect(blocks[0]).toMatchObject({ name: 'StartData', version: 2 })
    expect(blocks.at(-1)!.name).toBe('EndData')
    const ident = findIdent(blocks)
    expect(ident.layout).toBe('v3')
    // Spell costs are stored sign-flipped: raw2ndSpellCost (38) is -236 on the tooltip.
    expect(ident.identifications.map(i => [i.kind, i.value])).toEqual([
      [69, 109],
      [17, 41],
      [34, -36],
      [24, -108],
      [25, -697],
      [23, -21],
      [4, 16],
      [81, 227],
      [38, 236],
    ])
    for (const i of ident.identifications)
      expect(i.meter).toBeTypeOf('number')
  })

  it('selects the legacy identification layout from the version byte', () => {
    const ident = findIdent(decodeBlocks([0, 1, 3, 1, 1, 0, 5, 4, 42, 255]))
    expect(ident.layout).toBe('legacy')
    expect(ident.identifications).toEqual([{ kind: 5, base: 2, value: 42, preid: false }])
  })

  it('does not mistake a legacy roll followed by RerollData for a v3 entry', () => {
    const blocks = decodeBlocks([0, 0, 3, 1, 0, 5, 42, 5, 4, 6, 1, 20, 255])
    expect(blocks.map(b => b.name)).toEqual(['StartData', 'IdentificationData', 'RerollData', 'ShinyData', 'EndData'])
    expect(findIdent(blocks).identifications).toEqual([{ kind: 5, base: null, value: 42, preid: false }])
  })

  it('reads v3 crafted blocks (durability, damage, custom identifications)', () => {
    const blocks = decodeBlocks([0, 2, 8, 20, 10, 10, 200, 1, 3, 1, 0, 20, 40, 12, 1, 5, 20, 0, 255])
    expect(blocks.slice(1, -1)).toEqual([
      { id: DataBlockId.DurabilityData, name: 'DurabilityData', maxDurability: 10, currentDurability: 5 },
      { id: DataBlockId.DamageData, name: 'DamageData', dps: 100, attackSpeedId: 3, damages: [{ damageTypeId: 0, min: 10, max: 20 }] },
      { id: DataBlockId.CustomIdentificationData, name: 'CustomIdentificationData', identifications: [{ statId: 5, value: 10, flags: 0, meter: undefined }] },
    ])
  })

  it('reads legacy crafted blocks with the effect strength byte', () => {
    const blocks = decodeBlocks([0, 1, 8, 100, 20, 10, 10, 3, 1, 0, 20, 40, 255])
    expect(blocks.slice(1, -1)).toEqual([
      { id: DataBlockId.DurabilityData, name: 'DurabilityData', effectStrength: 100, maxDurability: 10, currentDurability: 5 },
      { id: DataBlockId.DamageData, name: 'DamageData', attackSpeedId: 3, damages: [{ damageTypeId: 0, min: 10, max: 20 }] },
    ])
  })

  it('reads the flags byte and the meter byte it announces', () => {
    const ident = findIdent(decodeBlocks([0, 2, 3, 1, 1, 0, 5, 2, 6, 7, 1, 255]))
    expect(ident.identifications[0]).toMatchObject({ kind: 5, base: 1, value: 3, flags: 7, meter: 1, preid: false })
  })

  it('reads pre-identified entries without a value', () => {
    const ident = findIdent(decodeBlocks([0, 2, 3, 1, 1, 1, 5, 4, 6, 2, 20, 0, 255]))
    expect(ident.identifications).toEqual([
      { kind: 5, base: 2, value: null, preid: true },
      { kind: 6, base: 1, value: 10, flags: 0, preid: false },
    ])
  })

  it('reads the mount blocks', () => {
    const blocks = decodeBlocks([0, 2, 16, 0, 21, 1, 1, 5, 10, 14, 3, 10, 255])
    expect(blocks.map(b => b.name)).toEqual(['StartData', 'MountTypeData', 'MountStatsMaxData', 'UsesData', 'EndData'])
    expect(blocks[2]).toMatchObject({ estimatedMaxStats: 1, stats: [{ statId: 5, max: 5 }] })
  })
})

describe('decodeBlocks v4 layout (Wynntils ENCODING_STANDARD version 4)', () => {
  it('decodes a shared v4 item to the end', () => {
    // From Wynnpool's decoder fixtures (MIT).
    const blocks = parseIdString('\u{F0003}\u{F0100}\u{F0241}\u{F7363}\u{F656E}\u{F6465}\u{F6420}\u{F4C61}\u{F6D65}\u{F6E74}\u{F0003}\u{F0501}\u{F0139}\u{F461E}\u{FAF09}\u{FB70B}\u{F0500}\u{F2350}\u{F5C1D}\u{F0017}\u{F6480}\u{F0123}\u{F0052}\u{FC801}\u{F8402}\u{F2401}\u{F0036}\u{F4420}\u{F0004}\u{F0303}\u{F5555}\u{F4005}\u{F0705}\u{F04FF}')
    expect(blocks[0]).toMatchObject({ name: 'StartData', version: 3 })
    expect(blocks.at(-1)!.name).toBe('EndData')
    const ident = blocks.find((b): b is IdentificationDataBlock => b.name === 'IdentificationData')!
    expect(ident.layout).toBe('v4')
  })

  it('reads rolled stats with their meter and perfect bytes, in both modes', () => {
    const [, normal] = decodeBlocks([0, 3, 3, 2, 0, 5, 6, 0, 0, 7, 20, 0xFF, 1, 255])
    expect(normal).toMatchObject({ identifications: [
      { kind: 5, base: null, value: 3, meter: 0, perfect: false },
      { kind: 7, base: null, value: 10, meter: undefined, perfect: true },
    ] })
    const [, extended] = decodeBlocks([0, 3, 3, 1, 1, 1, 5, 4, 6, 2, 20, 36, 1, 255])
    expect(extended).toMatchObject({ identifications: [
      { kind: 5, base: 2, value: null, preid: true },
      { kind: 6, base: 1, value: 10, meter: 36, perfect: true, preid: false },
    ] })
  })

  it('reads tier 7 powders and the powder special', () => {
    // Earth VII (7), empty, Air VII (35), Thunder I (8): 000111 000000 100011 001000
    const [, powders, end] = decodeBlocks([0, 3, 4, 4, 4, 0b00011100, 0b00001000, 0b11001000, 9, 7, 255])
    expect(powders).toEqual({
      id: DataBlockId.PowderData,
      name: 'PowderData',
      powderSlots: 4,
      powders: [{ element: 0, tier: 7 }, { element: 4, tier: 7 }, { element: 1, tier: 1 }],
      special: { id: 9, tier: 7 },
    })
    expect(end?.name).toBe('EndData')
  })

  it('reads the special byte even without powders', () => {
    const blocks = decodeBlocks([0, 3, 4, 2, 0, 0, 5, 4, 255])
    expect(blocks.map(b => b.name)).toEqual(['StartData', 'PowderData', 'RerollData', 'EndData'])
  })

  it('reads crafted stats', () => {
    const [, custom] = decodeBlocks([0, 3, 12, 1, 5, 20, 12, 0, 255])
    expect(custom).toMatchObject({ identifications: [{ statId: 5, value: 10, meter: 12, perfect: false }] })
  })

  it('refuses a newer version instead of misreading it', () => {
    expect(() => decodeBlocks([0, 4, 255])).toThrow('Unsupported encoding version: 5')
  })
})

describe('powders before v4', () => {
  it('keeps tier 6 powders on their own element', () => {
    // Earth VI (6) and Air VI (30): 00110 11110
    const [, powders] = decodeBlocks([0, 2, 4, 2, 2, 0b00110111, 0b10000000, 255])
    expect(powders).toMatchObject({ powders: [{ element: 0, tier: 6 }, { element: 4, tier: 6 }] })
  })

  it('refuses a powder block cut short', () => {
    expect(() => decodeBlocks([0, 2, 4, 2, 2, 0b00110111])).toThrow(/unexpected end/i)
  })
})
