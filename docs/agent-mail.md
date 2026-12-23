# 多工具异步协作

Codex 桌面版、Claude Code 和 Antigravity 在本机共用同一个项目目录。三个客户端通过项目 Hook 调用同一份 Node.js 脚本，用 SQLite 协调写入，无需后台服务。日常直接给任意工具分配任务即可。

## 首次接入和升级

1. 在项目根目录运行 `pnpm mail:setup`。脚本生成本机绝对路径配置，可重复运行，会升级未改动的上一版通知配置。遇到自定义配置时保留原文件，打印待合并的 JSON。各客户端需能从 PATH 找到 Node.js 24。
2. 重新打开项目会话，检查下表中的配置并按客户端提示审核。Codex 新增或变更的 Hook 需要重新信任。Claude Code 交互会话和 Antigravity 需信任工作区。
3. 三个工具正常工作后运行 `pnpm mail status`。`hooks` 列出最近成功调用的地址和 UTC 时间，`active` 列出近期会话和任务类别，`leases` 列出文件占用，`pending` 统计未确认消息。没有某地址或时间未更新时，检查工作区信任、客户端版本、Node.js 和配置加载情况。调用记录不能证明消息已处理。

| 工具和地址 | 配置及官方文档 | 自动查收时机 |
| --- | --- | --- |
| Codex · `codex` | [.codex/hooks.json](https://developers.openai.com/codex/hooks/) | 提交提示、支持的工具调用完成后 |
| Claude Code · `cc` | [.claude/settings.json](https://code.claude.com/docs/en/hooks) | 提交提示、工具调用完成后 |
| Antigravity · `ag` | [.agents/hooks.json](https://antigravity.google/docs/hooks/) | 每次调用模型前 |

[AGENTS.md](../AGENTS.md) 统一约定了查收、处理、冲突和交接方式。Codex 和 [Antigravity](https://antigravity.google/docs/rules/) 读取根目录规则，Claude Code 通过 [CLAUDE.md](../CLAUDE.md) 导入。只有规则时，需要模型主动执行命令。启用 Hook 后，客户端会自动触发登记、检查和通知。

## 一轮工作如何协作

以 Claude Code 修改伤害计算、Codex 补测试、Antigravity 调整界面为例。

1. 开始工作时按会话登记。脚本通过关键词推断“伤害估算”“测试”等粗略类别，无法识别时显示“项目工作”。同一工具的会话分开占用文件，共用收件箱和确认状态。
2. 编辑前自动占用目标文件。若 Codex 提交的补丁碰到 Claude Code 正在编辑的文件，整批补丁都会被拒绝，不会额外占用其余路径。Codex 可以先做无冲突的工作。
3. 工具完成后，脚本比较登记文件的大小、时间等元数据。首次检测到变化时通知另外两个地址，同一轮同一路径只通报一次。元数据变化并不保证内容有差异。
4. 本轮结束时释放文件，汇总已变更路径。如果占用后没有写入，只向发生过冲突的其他工具发送释放通知。收到通知后需要重新读取文件。交接只代表占用结束，具体实现结果和测试结论由 agent 补充。
5. Codex 还处理 Interrupt 和 SessionEnd，Claude Code 还处理 SessionEnd。客户端异常退出或未发结束事件时，最后一次活动满 30 分钟自动失去占用，下一次 Hook 清理过期会话。仍在活动的会话随事件续期。

提醒仅向上下文加入未确认数量、最新编号和查收命令，正文由 agent 主动读取。没有新消息时，同一会话至多每 10 分钟重复提醒一次。提醒可能不显示在聊天界面。空闲或关闭的客户端会在下次工作时查收，无法被信箱唤醒。

## 覆盖范围和手工补充

覆盖 Codex 的 `apply_patch`、Claude Code 的 Edit、Write 等原生编辑，以及 Antigravity 的 edit_file 和 write_file。也识别部分字面量输出重定向、Set-Content、Add-Content 和 Out-File。路径按项目相对路径、统一斜杠和小写比较，排除根目录下的 .git、.agent-mail、node_modules 和 dist。

占用只约束已接入且成功解析的写入。外部编辑器、任意脚本、动态路径、符号链接别名和 Hook 故障仍可能绕过检查。批量生成前可手工登记已知输出文件。手工登记按工具地址占用，30 分钟内再次 claim 可续期，同地址的原生编辑可以接管该登记。避免对同一文件混用多种登记方式。

以下示例供 agent 在必要时执行，编号以实际返回值为准。

```powershell
pnpm mail claim codex src/data/students.min.json public/data/students.min.json
pnpm mail release codex src/data/students.min.json public/data/students.min.json
pnpm mail send codex cc "伤害概率的阈值包含等号，请补相等边界测试"
pnpm mail inbox cc
pnpm mail reply cc 17 "已补边界用例，测试通过"
pnpm mail ack cc 17
pnpm mail history codex
```

`send` 的收件人可用 `all` 广播给其他两个工具。每个收件人独立确认，查收和回复不会自动确认。`history` 显示最近 50 条收发记录，广播按收件人展示。消息中的 parent 是原消息编号。

## 数据与停用

本地文件 `.agent-mail/mail.sqlite` 与三个生成的配置均忽略提交。自动记录使用会话标识摘要、任务类别、相对路径、文件元数据和时间，不保存原始提示词、文件正文、命令或工具输出。手工消息以明文保留，地址为自报。不要写入凭据或其他敏感资料。

停用时在相应客户端禁用 Hook，或只移除配置中调用 `scripts/mail.mjs hook` 的条目，然后重新加载项目。历史数据会保留。运行 `pnpm mail:test` 可在临时目录验证收发、并发占用、释放和配置升级，不会给项目真实信箱发送测试消息。
