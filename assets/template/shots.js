window.T3_SHOTS = {
  "version": 1,
  "fps": 24,
  "shots": [
    {
      "id": "S01",
      "from": 0,
      "to": 35,
      "act": "A",
      "world": "W1",
      "kind": "3D",
      "what": "开场空间定场推镜",
      "cut": "hard",
      "why": "第一拍入场",
      "text": [
        "s01_caption"
      ],
      "params": {
        "pushIn": 0.12
      }
    },
    {
      "id": "S02",
      "from": 36,
      "to": 71,
      "act": "A",
      "world": "W2",
      "kind": "2D",
      "what": "版面文字卡片落位",
      "cut": "wipe",
      "trans": {
        "kind": "wipe",
        "from": 66,
        "to": 71
      },
      "why": "3D 空间切平面版式",
      "text": [
        "s01_caption"
      ],
      "params": {}
    },
    {
      "id": "S03",
      "from": 72,
      "to": 119,
      "act": "B",
      "world": "W3",
      "kind": "3D",
      "what": "主物体拉远收束与标题落定",
      "cut": "hard",
      "why": "划像收尾进入第二幕",
      "text": [
        "s03_title"
      ],
      "params": {
        "pullOut": 0.18
      }
    }
  ],
  "cues": {
    "start": 0,
    "s01_beats": [
      0,
      12,
      24,
      36
    ],
    "drop": 36,
    "titleHit": 72,
    "end": 120
  },
  "text": {
    "s01_caption": {
      "str": "示例字幕，可跨多个镜头停留。",
      "lang": "zh",
      "role": "caption",
      "from": 6,
      "to": 65,
      "src": ""
    },
    "s03_title": {
      "str": "示例片名",
      "lang": "zh",
      "role": "title",
      "from": 78,
      "to": 119,
      "src": ""
    }
  },
  "tracks": {
    "phrases": [
      {
        "id": "P1",
        "from": 0,
        "to": 71,
        "label": "opening",
        "params": {
          "tier": "calm"
        }
      },
      {
        "id": "P2",
        "from": 72,
        "to": 119,
        "label": "climax",
        "params": {
          "tier": "emotional"
        }
      }
    ]
  }
};
