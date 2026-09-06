# 正常权限会话下 `finalize_plan` 会不会每次都要所有者点头

Type: task
Status: open

## Question
`DesignSync` 的 `finalize_plan` 工具说明写着「Call this after the user has reviewed and
approved the plan」。但[设置 Claude Design 设计系统项目](03-claude-design-project.md) §5 的
写链路往返是在 **bypass permissions** 会话里跑的,没有弹出任何审阅步骤,所以**这句话在正常
权限会话下到底意味着什么,仍是未知**。

**为什么这是一张票**:地图 Notes 流程约束第一条写着「视觉验证是 agent 自助流程,
**用户不进这个循环**」——所有者明确表过态:能看能玩,但没时间逐轮参与。
如果每次 `finalize_plan` 都要所有者点一次头,那条前提在设计推送这条路上就不成立,
设计迭代的节奏要重新设计(例如攒批推送、或把审阅集中到批次末)。

**怎么验**:在一个**非 bypass** 的会话里,对 `design/` 推一个占位文件走完
`finalize_plan` → `write_files`,看会不会出现审阅/确认步骤;然后删掉。
[设置 Claude Design 设计系统项目](03-claude-design-project.md) §5 已经把这套探针跑通过一遍,
照抄即可,唯一变量是会话的权限模式。

**答案要记录**:会不会弹、弹的是什么形态(工具授权一次性 / 每次计划一次)、
以及若每次都弹,设计推送的节奏怎么安排才不违反「所有者不进逐轮循环」。

**它阻塞的不是设计内容的决策,是第一次真实推送的体验。**所以不挡别的票,但应当在
第一次真推之前答掉。
