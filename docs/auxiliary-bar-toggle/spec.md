# Spec: 右侧辅助栏弹出效果

## Objective
用户点击任意触发器后，mini-claude 聊天面板在 VS Code 最右侧 Secondary Sidebar 弹出。Toggle 模式：同一操作可打开也可关闭。

## 行为规格

### 场景 1：首次打开（视图在 Primary Sidebar）
1. 辅助栏在右侧打开
2. 弹出 "Move Focused View" 选择器
3. 用户选择 "Secondary Side Bar"
4. 聊天视图出现在右侧，位置持久化

### 场景 2：后续打开（视图已在 Auxiliary Bar）
- 若辅助栏关闭 → 打开辅助栏，聚焦聊天视图
- 若辅助栏已打开且聊天可见 → 关闭辅助栏 (toggle)

### 场景 3：从不同触发器触发
行为与场景 2 一致。

### 场景 4：手动关闭后重新打开
辅助栏重新打开，聊天视图获得焦点。

## Tech Stack
TypeScript + webpack + pnpm（不变）

## Testing Strategy
- 自动化：activation + 命令注册测试
- 手动：F5 验证辅助栏弹出 + toggle 行为

## Success Criteria
1. pnpm run compile 成功
2. pnpm run lint 无 error
3. pnpm test 通过
4. F5 手动验证右侧辅助栏弹出 + toggle

## 归档日期
2026-06-18
