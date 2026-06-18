# Spec: mini-claude VS Code 插件项目初始化

## Objective

在 `/Users/lxy/Documents/mini-claude` 下初始化一个标准的 VS Code 插件项目骨架。完成后应能在 VS Code 中按 F5 启动 Extension Development Host，看到插件被激活。

交互形态：侧边栏聊天面板（webview-based chat panel），后续开发。

## Tech Stack

| 层面 | 选择 | 说明 |
|------|------|------|
| 语言 | TypeScript 5.x | VS Code 插件开发标准语言 |
| 打包 | webpack 5.x | VS Code 官方脚手架默认打包方案 |
| 运行时 | Node.js >= 18 | VS Code 扩展宿主环境要求 |
| 测试 | @vscode/test-electron + Mocha | VS Code 官方扩展测试框架 |
| Lint | ESLint + @typescript-eslint | 官方脚手架标配 |
| 格式化 | Prettier | 官方脚手架标配 |
| API | VS Code Extension API (vscode) | 所有扩展能力来源 |

## Commands

```bash
npm run compile   # webpack production build → dist/extension.js
npm run watch     # webpack dev watch 模式
npm test          # Mocha + @vscode/test-electron
npm run lint      # ESLint 检查
npm run package   # vsce package
```

## Project Structure

```
mini-claude/
├── .vscode/
│   ├── launch.json          # F5 启动 EDH 配置
│   └── tasks.json           # 预编译 task
├── src/
│   └── extension.ts         # 插件入口：activate / deactivate
├── test/
│   └── extension.test.ts    # 插件激活的基础测试
├── .vscodeignore
├── .eslintrc.json
├── .prettierrc
├── tsconfig.json
├── webpack.config.js
├── package.json
├── README.md
└── .gitignore
```

## Code Style

```typescript
import * as vscode from 'vscode';

export function activate(context: vscode.ExtensionContext) {
    console.log('mini-claude is now active');

    const disposable = vscode.commands.registerCommand('mini-claude.helloWorld', () => {
        vscode.window.showInformationMessage('Hello from mini-claude!');
    });

    context.subscriptions.push(disposable);
}

export function deactivate() {}
```

- 2 空格缩进、单引号、分号结尾
- PascalCase 组件/类, camelCase 变量/函数
- TypeScript strict mode

## Testing Strategy

- 框架：Mocha + @vscode/test-electron
- 测试位置：`test/` 目录
- 最小覆盖：至少 1 个 activation 冒烟测试
- 运行：`npm test`

## Boundaries

### Always do
- 编译通过后再确认完成
- 遵循 npm scripts 约定
- TypeScript strict mode

### Ask first
- 添加第三方依赖
- 修改 webpack/tsconfig 配置

### Never do
- 硬编码密钥、token
- 引入 AI/LLM 相关依赖
- 在这个阶段写业务逻辑代码

## Success Criteria

| # | 条件 | 验证方式 |
|---|------|----------|
| 1 | `npm run compile` 成功 | 退出码 = 0 |
| 2 | `npm run watch` 不报错 | 无编译错误 |
| 3 | `npm test` 通过 | Mocha 绿条 |
| 4 | `npm run lint` 无 warning/error | 退出码 = 0 |
| 5 | F5 启动 EDH 并看到插件激活 | VS Code 手动验证 |
