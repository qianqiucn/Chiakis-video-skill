# lib/motion 示例和测试

- `index.html`、`demo.js`：每个动作一格的演示页，用 `scripts/snap.mjs` 截帧看。
- 测试只要 Node，不开浏览器：`node assets/examples/motion/run_tests.mjs` 会跑所有 `test_*.mjs`。
- `_harness.mjs` 在 Node 里代替页面，把模板的脚本载进来。加新动作时照着写一个 `test_动作.mjs`：首帧、落点、单调、重复取值一致。
