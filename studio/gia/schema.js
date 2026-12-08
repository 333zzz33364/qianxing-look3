// GIA v1 protobuf schema、常量表与包外壳编解码（供 codec.js 与 script-codec.js 共用）。

import protobuf from 'protobufjs'

export const GIA_PROTO = String.raw`
syntax = "proto3";
// Root.graph is singular in the game's canonical schema, but template-list
// assets legally emit field 1 more than once.  Model it as repeated here so
// protobufjs does not discard every template except the last one while reading.
message Root { repeated GraphUnit graph = 1; repeated GraphUnit accessories = 2; string filePath = 3; optional uint32 modeFlag = 4; string gameVersion = 5; }
message GraphUnit {
  message Id { int32 class = 2; int32 type = 3; int32 id = 4; }
  Id id = 1; repeated Id relatedIds = 2; string name = 3; int32 which = 5; UiControlGroup ui = 19;
  ScriptMappingWrapper script = 35;
}
message ScriptMappingWrapper { ScriptMapping mapping = 1; }
message ScriptMapping { uint32 id = 1; string name = 2; string file_path = 3; string source = 5; }
message UiControlGroup {
  ContentWrapper content = 1;
  message ContentWrapper {
    uint32 guid = 501; repeated Info info = 502; repeated uint32 children = 503; uint32 parent = 504; repeated Data data = 505;
    message Info {
      oneof value { WrapperGuid guid = 11; WrapperInt32 index = 12; WrapperGuidList related = 14; string empty15 = 15; string empty16 = 16; }
      int32 field501 = 501; int32 field502 = 502; InfoDetails details = 503;
    }
    message InfoDetails { oneof value { string empty15 = 15; string empty17 = 17; } int32 field501 = 501; int32 field502 = 502; int32 field503 = 503; }
    message Data {
      oneof value {
        Transform transform = 11; WrapperString name = 12; Field14 field14 = 14;
        string empty72 = 72; string empty73 = 73; string empty74 = 74; string empty75 = 75;
        bytes empty76 = 76; string empty77 = 77; string empty78 = 78; string empty79 = 79;
        string empty80 = 80; string empty81 = 81; string empty82 = 82; string empty83 = 83;
        string empty84 = 84; bytes empty85 = 85; string empty86 = 86;
      }
      int32 field501 = 501; int32 field502 = 502; Details details = 503;
    }
    message Details {
      oneof value {
        Transform transform = 13; Field14 field14 = 14; RootChildRef rootChildRef = 73;
        GenericSlot genericSlot = 74; TextConfig textConfig = 75; CursorConfig cursorConfig = 76;
        bytes templateRefSlot = 77; FooterSlot footerSlot = 78; ContainerNodeConfig containerNodeSlot = 79;
        GridViewConfig gridView = 80; ButtonPresetConfig buttonPreset = 81; KeyHintConfig keyHint = 83;
        ImageSlotConfig imageSlot = 84; ImageConfig image = 85; bytes effectSlot = 86;
        string fullscreenEffectSlot = 87;
      }
      int32 field501 = 501; int32 field502 = 502; int32 field503 = 503; NodeRef nodeRef = 504;
    }
  }
}
message WrapperString { string value = 501; }
message WrapperInt32 { int32 value = 501; }
message WrapperGuid { uint32 value = 501; }
message WrapperGuidList { repeated uint32 value = 501; }
message NodeRef { int32 class = 2; int32 type = 3; int32 id = 4; }
message Field14 { optional string empty15 = 15; ClientInitialState field17 = 17; int32 field501 = 501; bool initiallyInactive = 502; }
message ContainerNodeConfig { bool isolateNavigation = 501; bool disableKeyEventPassthrough = 502; bool disableCursorEventPassthrough = 503; bool showCursor = 504; }
message ClientInitialState { bool initiallyHidden = 503; }
message Vector3 { float x = 1; float y = 2; float z = 3; }
message RectTransform {
  Vector3 scale = 501; Vector2 anchorMin = 502; Vector2 anchorMax = 503; Vector2 offset = 504;
  Vector2 size = 505; Vector2 pivot = 506; Vector3 field508 = 508;
  message Vector2 { float x = 501; float y = 502; }
}
message Transform {
  oneof value { string empty11 = 11; MultiPlatform multiPlatform = 12; }
  int32 type = 501;
  message MultiPlatform {
    repeated Platform platforms = 501; int32 field502 = 502; int32 field504 = 504;
    message Platform { int32 platformType = 501; RectTransform transform = 502; }
  }
}
message RootChildRef { int32 guid = 501; }
message GenericSlot {
  int32 field501 = 501;
  repeated GenericRef field502 = 502;
  message GenericRef { GenericItem field1 = 1; message GenericItem { int64 id = 1; } }
}
message TextConfig {
  int32 field501 = 501; int32 adaptive = 502; int32 field503 = 503; uint32 color = 504;
  uint32 color2 = 505; int32 outlineOff = 506; uint32 color3 = 507; int32 align = 508; int32 verticalAlign = 509;
  WrapperString text = 510; int32 field511 = 511; int32 fontSize = 512; int32 minimumFontSize = 513; ViewFlags viewFlags = 62;
  message ViewFlags { int32 field502 = 502; int32 field503 = 503; }
}
message CursorConfig { int32 field501 = 501; }
message UIEffectConfig { optional uint32 animationId = 501; optional bool playSoundEffect = 502; optional uint32 layer = 503; }
message GridViewConfig {
  int32 field501 = 501; GridVector cellSize = 502; GridVector gap = 503; GridVector padding1 = 504;
  GridVector padding2 = 505; int32 field507 = 507; int32 field508 = 508; int32 field509 = 509;
  int32 field511 = 511; int32 field512 = 512;
  message GridVector { float field501 = 501; float field502 = 502; }
}
message ButtonPresetConfig {
  int32 defaultChild = 501; int32 hoverChild = 502; int32 pressedChild = 503;
  int32 disabledChild = 504; int32 interactable = 505; int32 clickAudioId = 506;
  int32 raycastTarget = 507;
}
message KeyHintConfig { optional int32 field501 = 501; optional int32 field502 = 502; }
message ImageSlotConfig { uint32 field502 = 502; uint32 assetId = 503; int32 imageType = 504; }
message ImageConfig {
  int32 enableMask = 501; int32 field502 = 502; int32 field503 = 503; int32 field504 = 504; int32 field505 = 505;
  int32 field506 = 506; int32 field507 = 507; int32 field508 = 508; int32 enableSoftEdge = 509; int32 softEdgePixel = 510;
  SliceVector border = 511; float field512 = 512; float field513 = 513; int32 enableFill = 514;
  int32 fillType = 515; int32 reverseMask = 516;
  message SliceVector { float field501 = 501; float field502 = 502; }
}
message FooterSlot { int32 field505 = 505; }
`

export const { root: protobufRoot } = protobuf.parse(GIA_PROTO, { keepCase: false })
export const RootType = protobufRoot.lookupType('Root')
export const UIEffectConfig = protobufRoot.lookupType('UIEffectConfig')
export const HEADER_BYTES = 20
export const TAIL_BYTES = 4
export const HEAD_TAG = 0x0326
export const TAIL_TAG = 0x0679

export const PRESET_INDEX = { image: 23, 'server-container': 24, container: 25, grid: 26, reference: 27, button: 28, animation: 29, fullscreen: 30, textbox: 31, textwindow: 32, cursor: 33, keyhint: 34 }
// 客户端 Info.index 是持久资产编号，不能由控件类型推断。
export const PLATFORM_INDEX = { KEYBOARD: 0, TOUCHSCREEN: 1, CONTROLLER_CONSOLE: 2, CONTROLLER_MOBILE: 3 }
export const SERVER_CONTROL_ASSET = 'server-control-template'
export const CLIENT_CONTROL_ASSET = 'client-control-template'
export const INDEX_PLATFORM = Object.fromEntries(Object.entries(PLATFORM_INDEX).map(([key, value]) => [value, key]))

export const CLIENT_DATA_SCHEMA = Object.freeze({
  container: [
    ['2/15', 'name', null], ['4/86', 'field14', 'field14'], ['1/12', 'transform', 'transform'],
    ['63/83', 'empty73', 'genericSlot'], ['68/91', 'empty78', 'containerNodeSlot'], ['67/90', 'empty77', 'footerSlot'],
  ],
  textbox: [
    ['2/15', 'name', null], ['4/86', 'field14', 'field14'], ['1/12', 'transform', 'transform'],
    ['63/83', 'empty73', 'genericSlot'], ['64/84', 'empty74', 'textConfig'], ['67/90', 'empty77', 'footerSlot'],
  ],
  cursor: [
    ['2/15', 'name', null], ['4/86', 'field14', 'field14'], ['1/12', 'transform', 'transform'],
    ['63/83', 'empty73', 'genericSlot'], ['65/85', 'empty75', 'cursorConfig'], ['67/90', 'empty77', 'footerSlot'],
  ],
  reference: [
    ['2/15', 'name', null], ['4/86', 'field14', 'field14'], ['1/12', 'transform', 'transform'],
    ['63/83', 'empty73', 'genericSlot'], ['66/89', 'empty76', 'templateRefSlot'], ['67/90', 'empty77', 'footerSlot'],
  ],
  grid: [
    ['2/15', 'name', null], ['4/86', 'field14', 'field14'], ['1/12', 'transform', 'transform'],
    ['63/83', 'empty73', 'genericSlot'], ['69/92', 'empty79', 'gridView'], ['67/90', 'empty77', 'footerSlot'],
  ],
  button: [
    ['2/15', 'name', null], ['4/86', 'field14', 'field14'], ['1/12', 'transform', 'transform'],
    ['63/83', 'empty73', 'genericSlot'], ['70/93', 'empty80', 'buttonPreset'], ['67/90', 'empty77', 'footerSlot'],
  ],
  textwindow: [
    ['2/15', 'name', null], ['4/86', 'field14', 'field14'], ['1/12', 'transform', 'transform'],
    ['63/83', 'empty73', 'genericSlot'], ['71/94', 'empty81', 'textConfig'], ['67/90', 'empty77', 'footerSlot'],
  ],
  keyhint: [
    ['2/15', 'name', null], ['4/86', 'field14', 'field14'], ['1/12', 'transform', 'transform'],
    ['63/83', 'empty73', 'genericSlot'], ['72/95', 'empty82', 'keyHint'], ['67/90', 'empty77', 'footerSlot'],
  ],
  image: [
    ['2/15', 'name', null], ['4/86', 'field14', 'field14'], ['1/12', 'transform', 'transform'],
    ['63/83', 'empty73', 'genericSlot'], ['73/96', 'empty83', 'imageSlot'], ['74/97', 'empty84', 'image'],
    ['67/90', 'empty77', 'footerSlot'],
  ],
  animation: [
    ['2/15', 'name', null], ['4/86', 'field14', 'field14'], ['1/12', 'transform', 'transform'],
    ['63/83', 'empty73', 'genericSlot'], ['75/98', 'empty85', 'effectSlot'], ['67/90', 'empty77', 'footerSlot'],
  ],
  fullscreen: [
    ['2/15', 'name', null], ['4/86', 'field14', 'field14'], ['1/12', 'transform', 'transform'],
    ['63/83', 'empty73', 'genericSlot'], ['76/99', 'empty86', 'fullscreenEffectSlot'], ['67/90', 'empty77', 'footerSlot'],
  ],
})

export const DETAILS_MARKER = Object.freeze({
  '4/23': 5, '4/86': 5, '1/12': 4, '62/82': 64, '63/83': 65, '64/84': 66, '65/85': 67,
  '66/89': 68, '67/90': 69, '68/91': 70, '69/92': 71, '70/93': 72,
  '71/94': 66, '72/95': 74, '73/96': 75, '74/97': 76, '75/98': 77, '76/99': 78,
})

export const SERVER_GROUP_DATA_SCHEMA = Object.freeze([
  ['2/15', 'name', null],
  ['4/23', 'field14', 'field14'],
  ['1/12', 'transform', 'transform'],
  ['62/82', 'empty72', 'rootChildRef'],
])

export function finiteNumber(value, fallback) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

export function nodeRef(guid) { return { class: 1, type: 8, id: guid } }

export function detail(guid, field501, field502, value) {
  return { ...value, field501, field502, field503: 1, nodeRef: nodeRef(guid) }
}

export function encodeRootPayload(rootObject) {
  const error = RootType.verify(rootObject)
  if (error) throw new Error(`GIA encode validation failed: ${error}`)
  return Buffer.from(RootType.encode(RootType.create(rootObject)).finish())
}

export function wrapPayload(payload) {
  const out = Buffer.alloc(HEADER_BYTES + payload.length + TAIL_BYTES)
  out.writeUInt32BE(out.length - 4, 0)
  out.writeUInt32BE(1, 4)
  out.writeUInt32BE(HEAD_TAG, 8)
  out.writeUInt32BE(3, 12)
  out.writeUInt32BE(payload.length, 16)
  Buffer.from(payload).copy(out, HEADER_BYTES)
  out.writeUInt32BE(TAIL_TAG, HEADER_BYTES + payload.length)
  return out
}

export function encodeGiaEnvelope(rootObject) {
  return wrapPayload(encodeRootPayload(rootObject))
}

export function decodeEnvelope(input) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input)
  if (buffer.length < HEADER_BYTES + TAIL_BYTES) throw new Error('GIA 文件过短')
  if (buffer.readUInt32BE(4) !== 1 || buffer.readUInt32BE(8) !== HEAD_TAG || buffer.readUInt32BE(12) !== 3) {
    throw new Error('不是受支持的 GIA v1 文件')
  }
  const payloadSize = buffer.readUInt32BE(16)
  if (payloadSize !== buffer.length - HEADER_BYTES - TAIL_BYTES) throw new Error('GIA payload 长度不一致')
  if (buffer.readUInt32BE(HEADER_BYTES + payloadSize) !== TAIL_TAG) throw new Error('GIA 尾标记无效')
  return buffer.subarray(HEADER_BYTES, HEADER_BYTES + payloadSize)
}

export function decodeRootObject(input) {
  return RootType.toObject(RootType.decode(decodeEnvelope(input)), {
    longs: Number, enums: Number, bytes: Buffer, defaults: false, arrays: true, objects: true,
  })
}
