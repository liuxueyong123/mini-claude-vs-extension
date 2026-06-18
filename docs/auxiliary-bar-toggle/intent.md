# mini-claude 右侧辅助栏弹出 — 意图总结

## 目标结果
点击触发器（编辑器图标/右键/命令面板）后，聊天面板在 VS Code 最右侧辅助栏（Secondary Sidebar）中弹出。Toggle 模式：按一次打开，再按一次关闭。

## 用户场景
开发者在编辑代码时，一键在右侧打开/关闭 mini-claude 聊天面板。

## 交互形态
- 首次使用：弹出 "Move Focused View" 选择器，用户选择 "Secondary Side Bar"
- 之后：toggle 辅助栏开/关
- 触发器：编辑器右上角图标、右键菜单、命令面板

## 技术约束
- viewsContainers 注册在 activitybar（VS Code 限制）
- 通过 workbench.action.moveFocusedView 移动视图
- 通过 workbench.action.toggleAuxiliaryBar 控制辅助栏
- 不使用 createWebviewPanel（editor split）

## 明确不做
- 不实现聊天逻辑、AI 调用
- 不修改 chatViewProvider.ts 的 HTML 内容

## 归档日期
2026-06-18
