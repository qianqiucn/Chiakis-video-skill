window.T3_SHOTS = {
  "version": 1,
  "fps": 24,
  "shots": [
    {
      "id": "S01",
      "from": 0,
      "to": 5,
      "act": "A",
      "world": "W01",
      "kind": "2D",
      "what": "画布主标题、小字与 DOM 标题样例",
      "cut": "hard",
      "text": ["t_title", "t_small", "t_dom_ok"],
      "params": { "pushIn": 0 },
      "x_shot_note": "unknown shot key preserved"
    },
    {
      "id": "S02",
      "from": 6,
      "to": 11,
      "act": "A",
      "world": "W01",
      "kind": "3D",
      "what": "三维贴图合规字与对照声明样例",
      "cut": "hard",
      "text": ["t_tex_ok", "t_tex_claim", "t_dom_ok"],
      "params": {}
    }
  ],
  "cues": {
    "beat0": 0,
    "mid_beats": [3, 6, 9]
  },
  "text": {
    "t_title": {
      "str": "主标题：示例短片",
      "lang": "zh",
      "role": "title",
      "from": 0,
      "to": 11,
      "src": "",
      "x_custom_tag": "preserve_me"
    },
    "t_small": {
      "str": "画布小字10px",
      "lang": "zh",
      "role": "note",
      "from": 0,
      "to": 11,
      "src": ""
    },
    "t_tex_ok": {
      "str": "三维贴图合规字",
      "lang": "zh",
      "role": "plaque",
      "from": 0,
      "to": 11,
      "src": ""
    },
    "t_tex_claim": {
      "str": "结论：已证明成立",
      "lang": "zh",
      "role": "plaque",
      "from": 0,
      "to": 11,
      "src": ""
    },
    "t_dom_ok": {
      "str": "DOM合规标题",
      "lang": "zh",
      "role": "caption",
      "from": 0,
      "to": 11,
      "src": ""
    }
  },
  "tracks": {
    "phrases": [
      {
        "id": "P1",
        "from": 0,
        "to": 11,
        "label": "text_audit fixture span",
        "params": {}
      }
    ]
  },
  "x_fixture_meta": {
    "purpose": "text_audit --type-sheet shots.js fixture",
    "keepUnknown": true
  }
};
