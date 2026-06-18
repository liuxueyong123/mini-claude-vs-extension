# 实施计划（终版）：右侧辅助栏 Toggle 弹出

## 概述
修改 extension.ts 的 openChat 命令，实现 toggle 模式的右侧辅助栏弹出。

## 架构决策
- 命令序列：focus → toggleAuxiliaryBar → moveFocusedView
- 不检测 sidebar 位置，每次执行完整序列
- 全部 VS Code 命令用 try-catch 包裹

## 任务列表
### Task 1：重写 openChat 命令 (1 file)
### Task 2：更新测试 (1 file)

## Grill 修订
- 顺序：moveFocusedView 移到 toggleAuxiliaryBar 之后
- 保持简单：不引入状态标记跳过重复操作

## 归档日期
2026-06-18
