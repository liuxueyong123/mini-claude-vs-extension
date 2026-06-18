# 实施计划：mini-claude VS Code 插件项目初始化

## 概述

手动搭建 VS Code 插件项目骨架，技术栈 TypeScript + webpack + pnpm。全部文件约 12 个，分 4 阶段完成。

## 架构决策

| 决策 | 选择 |
|------|------|
| 包管理器 | pnpm |
| 打包工具 | webpack 5.x |
| 入口文件 | `dist/extension.js` |
| TypeScript | strict, ES2022, commonjs |
| engines.vscode | `^1.93.0` |
| 激活事件 | `onCommand:mini-claude.helloWorld` |
| 测试框架 | Mocha + chai + @vscode/test-electron |
| webpack externals | vscode: `commonjs vscode` |
| source map | dev: `eval-source-map`, prod: `source-map` |

## 任务列表

### 阶段 1：项目基础
- Task 1：package.json
- Task 2：tsconfig.json

### 阶段 2：构建与调试
- Task 3：webpack.config.js + .vscode/tasks.json
- Task 4：.vscode/launch.json

### 阶段 3：源码与测试
- Task 5：src/extension.ts
- Task 6：test/extension.test.ts + test/runTest.ts

### 阶段 4：规范与元数据
- Task 7：.eslintrc.json + .prettierrc
- Task 8：.vscodeignore + .gitignore + README.md

## 命令

```bash
pnpm install        # 安装依赖
pnpm run compile    # production build
pnpm run watch      # dev watch
pnpm test           # Mocha + EDH
pnpm run lint       # ESLint
```

## Grill 修订

| 原计划 | 修订后 | 原因 |
|--------|--------|------|
| npm | pnpm | 用户偏好 |
| engines.vscode ^1.85.0 | ^1.93.0 | Language Model API 需要高基线 |
| 断言库未指定 | chai | 表达力更强 |
| 测试配置模糊 | test/ 排除在 webpack 外 | 测试代码不需打包 |
| source map 未明确 | dev: eval-source-map, prod: source-map | VS Code 调试最佳体验 |

## 归档日期
2026-06-18
