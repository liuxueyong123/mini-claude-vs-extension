# Intent: mini-claude 工具调用

- **核心目标：** 为 mini-claude agent 添加工具调用能力，AI 可以主动读取文件、搜索代码、列出目录、写文件、执行命令，自行理解项目上下文并执行操作
- **用户：** mini-claude 的开发者用户，当前需要手动 @file 喂上下文，希望 AI 能自主探索代码库
- **安全模型：** 读类工具（read_file、search_code、list_directory）AI 自主执行免确认；写类工具（write_file、execute_command）需用户在 UI 确认后才执行
- **成功标准：** AI 能主动调用工具理解代码并回答用户问题；工具调用在聊天中以折叠卡片形式呈现；写操作有确认机制
- **约束：** Extension Host 执行工具，Webview 只展示；路径限定在工作区内；第一版 5 个工具
- **非目标：** 不做工具市场/插件系统；不做用户自定义工具；不做 git 工具
