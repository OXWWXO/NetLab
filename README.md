<h1 align="center"><a href="https://oxwwxo.github.io/NetLab/"><img src="docs/cover.webp" width="100%" alt="PacketPath · 交互式计算机网络实验室"></a></h1>

[![NetLab tests](https://github.com/OXWWXO/NetLab/actions/workflows/test.yml/badge.svg)](https://github.com/OXWWXO/NetLab/actions/workflows/test.yml)
[![Publish NetLab](https://github.com/OXWWXO/NetLab/actions/workflows/pages.yml/badge.svg)](https://github.com/OXWWXO/NetLab/actions/workflows/pages.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**[在线体验 PacketPath](https://oxwwxo.github.io/NetLab/)** · 无需安装，打开即可开始实验（配套：[CS408 Lab](https://github.com/OXWWXO/cs408-lab) · [Math Lab](https://github.com/OXWWXO/math-lab) · [NetScope](https://github.com/OXWWXO/netscope) · [全部项目 ↗](https://oxwwxo.github.io/)）。

在浏览器里搭网络、改链路、制造丢包，再把过程逐帧倒回去看。面向计算机网络入门与 408 复习，界面为简体中文。

**v1.1.0：** 新增 CIDR 子网划分和最长前缀匹配实验，将 IPv4 地址计算、路由选择与数据包逐跳转发连接起来。

**技术栈：** 原生 HTML / CSS / JavaScript ES Modules；无需构建、后端、账号、AI API 或运行时第三方依赖。加载页面后，所有拓扑与事件都在浏览器内计算；它不探测本机网络，也不发送真实的协议报文。

> **上手试试**　在右上角打开「实验手册」，按步骤完成当前练习后，可直接进入下一个模块。六个模块按目录顺序循环。

**[打开路由沙盘 ↗](https://oxwwxo.github.io/NetLab/#rip)**　·　[浏览全部作品](https://oxwwxo.github.io/)

<details>
<summary>查看 PacketPath 实际界面</summary>

[![PacketPath 实机截图](docs/interface.webp)](https://oxwwxo.github.io/NetLab/#rip)

</details>

## 断开一条链路，观察路由怎样恢复

![PacketPath 的 15 秒操作演示](docs/demo.gif)

### 自由搭建与断链预测

1. 在 RIP 或 OSPF 画布下方打开「编辑与存档」，选择「新建双节点空图」，或直接修改当前场景。用「＋ 路由器」添加节点，选择「点选连线」后依次点击两个端点。每次连接创建一条代价为 1 的链路，按 Esc 可取消。支持 2–8 台路由器、最多 14 条链路。
2. 点选路由器作为观察点，在路由表中选择目的地。选定一条在线链路后，预测断链后路径不变、改道可达或不可达。程序用当前协议实际推演，对比断链前与重新收敛后的完整路径，并将回放定位到断链瞬间。若有多条等价路径，以当前算法选出的那一条为准。
3. 在「编辑与存档」中选择三个本机存档位之一保存。存档保留节点位置、链路代价与通断、观察点、目的地、注入的断链和 RIP 毒性逆转设置。载入时使用当前协议重算，不保留原回放进度。

本机存档仅在当前浏览器及站点可见。可用「导出 JSON」跨设备分享或备份，导入时会检查节点、重复边、代价范围和实验参数。兼容 NetLab 旧拓扑文件，旧文件默认观察首个节点到末个节点，不注入故障。

在 TCP 页下方选择丢包轮次与信号，预测慢启动阈值并提交。独立模型覆盖 18 个 RTT，假设在途量等于窗口，快速恢复合为一轮。第 9 轮丢包前窗口为 12 MSS，超时后回到 1 MSS，快速恢复结束时为 6 MSS。上方逐包回放仍采用固定接收窗口。

### 实现与演进

![编辑拓扑 → 路由仿真 → 事件序列 → 逐帧回放](docs/architecture.svg)

[更新日志](CHANGELOG.md) · [版本发布](https://github.com/OXWWXO/NetLab/releases) · [全部作品](https://oxwwxo.github.io/)

**Roadmap**　将独立的拥塞窗口模型接入逐包时序。

## 本地打开

解压后，在包含 `README.md` 的目录执行一条命令：

```sh
# Windows（Python 3）
py -m http.server 8000 --bind 127.0.0.1 --directory dist

# macOS / Linux（Python 3）
python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
```

打开 **http://127.0.0.1:8000/**。仅绑定本机回环地址；按 Ctrl+C 停止。端口被占用时，可将 8000 改成 8001。原始模块版本需要 HTTP 服务；直接双击 `dist/index.html` 会受浏览器的 `file://` 模块安全策略限制。部署到普通静态托管时以 **dist/** 为网页根目录，无需编译。六个实验可直接加上 `#rip`、`#ospf`、`#tcp`、`#packets`、`#subnet`、`#lpm` 定位。

## 第一次玩：三分钟看出 RIP 与 OSPF 的区别

1. 进入 **RIP**，选「双通道 · 跳数与代价」。观察 A 到 D：上路 A–B–D 两跳，链路开销 5 + 5；下路 A–C–E–D 三跳，开销 1 + 1 + 1。先猜 RIP 会选哪条。
2. 单步推进直至收敛，再查看 A 到 D 的下一跳。RIP 只数跳数，结果应为经 B、两跳。
3. 保持相同的拓扑切到 **OSPF**，推进到收敛。OSPF 比较累计开销，结果应为经 C、开销 3。
4. 注入一条故障，先看端点状态，再看其他节点何时更新。拖动节点只改变画布布局，不会改变路由代价；请用链路编辑器修改代价或连通性。
5. 试试 TCP 中的「末尾 ACK 丢失」：即使接收端收到最后一段，发送端仍可能超时重发。再到「数据包」查看跨网段通信，看 IP 地址与 MAC 地址各在哪些步骤发生变化。

右上角 **实验手册** 随当前实验更换，包含操作提示、思考问题及教学边界。

## 两道 408 IPv4 练习

1. 地址 192.0.2.130/26：掩码是 255.255.255.192，网络地址是 192.0.2.128，广播地址是 192.0.2.191，传统可用主机地址范围 192.0.2.129–192.0.2.190，共 62 个。先尝试自行按位计算，再在 CIDR 实验验证。改用 /31 看点到点链路两地址均可用的特殊情况，/32 则表示单地址。
2. 目的地址 192.0.2.130：转发表有 0.0.0.0/0、192.0.0.0/16、192.0.2.0/24 和 192.0.2.128/26。四项都匹配，/26 是最长匹配。把它们填入最长匹配实验，再换个仅命中 /0 的地址比较。

## 六个实验

| 实验 | 可以做什么 | 应该观察什么 |
| --- | --- | --- |
| RIP 距离向量 | 拖放路由器、编辑链路、注入断链；回放距离向量传播 | 信息按轮次从邻居传开；16 跳即不可达；毒性逆转改变通告行为 |
| OSPF 链路状态 | 使用相同拓扑调整正整数开销，观察 LSA 泛洪、SPF 与断链重收敛 | 单台路由器只按自己的链路状态数据库算最短路；跳数少不等于开销低 |
| TCP 滑动窗口 | 配置窗口、段数与 MSS；比较正常传输、数据段/ACK 丢失和快速重传场景 | Seq/ACK 按字节计数，累计确认、乱序缓存、超时重传与窗口前移是不同事件 |
| 数据包链路 | 同子网、跨子网、TTL 耗尽；对比冷/热 ARP 缓存，逐帧查看头部 | 广播止于本链路；MAC 随下一跳改写，端到端 IP 不随转发改变，转发路由器递减 TTL |
| CIDR 子网划分 | 交互式 IPv4 地址和前缀计算、等长子网划分，观察网络位、主机位和地址范围 | 网络地址 = IP 按位与掩码；普通子网保留网络/广播地址；/31、/32 单独处理 |
| 最长前缀匹配 | 编辑或选择转发表、改变目的 IP，查看同一目的地址的候选前缀 | 所有命中项中最长前缀优先；/0 匹配全部地址但优先级最低 |

## 模型边界

- **路由：** 无向点对点链路，以路由器 ID 代替网段前缀；两方向开销相同。离散轮次/步骤并非真实协议的秒数。RIP 使用固定单位链路，OSPF 使用配置的开销。等价路径只展示一个确定的下一跳，不表示真实 OSPF 不能等价多路径转发。
- **RIP：** 同轮从上一轮邻居距离向量更新，不使用全局最短路代替协议。仅聚焦跳数、不可达、距离向量和毒性逆转；不复现全部定时器。
- **OSPF：** 单区域、简化 Router-LSA 与点对点泛洪；不模拟 Hello 建邻、DR/BDR、完整可靠泛洪流程、所有 LSA 类型和老化。
- **TCP：** 已建立连接的单向字节流；采用固定窗口跨度与模拟时钟。这里的滑动窗口不等于完整拥塞控制；不模拟握手、慢启动、SACK 或真实链路 RTT 分布。
- **数据包：** 预设 IPv4 以太网和路由，不含 NAT、IPv6、真实抓包或交换机学习；ICMP 回显应答/差错报文是新生成的数据报，不是原请求原路“倒放”。
- **CIDR：** 32 位 IPv4 无类别编址；传统子网的可用地址数为 2^(32−前缀长度)−2（适用于 /0–/30 的计算模型，不代表所有地址都可实际分配）。/31 只在点到点链路场景下使用两个端点地址；/32 表示单地址，通常用于主机路由。
- **最长前缀匹配：** 对已安装的转发表逐条比较匹配位数，不模拟产生路由的控制平面；表中的度量值仅用于示意，规范化后的前缀必须唯一。实际相同前缀的路由优选可能考虑管理距离、度量值或等价多路径，不按路由表顺序决定真实设备最终转发行为。
- 切换路由协议可沿用当前编辑后的拓扑。刷新会重新开始，可从本机存档或 JSON 恢复实验。

## 项目结构

```text
dist/
  index.html           静态入口、实验目录、手册对话框
  app.js, base.css     按需加载、无刷新切换、模块生命周期和通用视觉
  routing.js, .css     SVG 拓扑、可编辑图、故障注入和路由表/回放
  rip.js, ospf.js      独立的离散事件路由引擎
  tcp.js, tcp.css      TCP 事件引擎与传输时序/窗口视图
  packets.js, .css     IPv4/ARP/ICMP 事件引擎与逐跳分析
  ipv4.js              IPv4 地址与 CIDR 纯计算工具
  subnet.js, .css      CIDR 二进制与子网计算
  lpm.js, .css         最长前缀匹配与转发表分析
tests/                 Node 内置测试运行器的回归测试
```

每个实验挂载到容器，再返回清理回调。路由引擎输入节点和链路，输出有序的完整快照，控制器只移动游标，因此可以逐步后退、暂停、恢复。TCP 和数据包实验各自导出纯模拟函数，可独立验证，不依赖 DOM。

## 运行测试

建议 Node.js 22 或更新版本。**不需要 npm install**：

```sh
npm test
```

测试覆盖路由度量与断链、TCP 字节序号/累计 ACK/重传、ARP 广播边界与 TTL、IPv4 地址与前缀边界、最长前缀匹配，以及界面入口切换与模块清理。浏览器手工验收可使用上述练习，加上缩窄窗口、快进/后退、打开并关闭实验手册，再切换协议。

## 延伸阅读

- RIP v2（RFC 2453）：https://www.rfc-editor.org/rfc/rfc2453
- OSPF v2（RFC 2328）：https://www.rfc-editor.org/rfc/rfc2328
- TCP（RFC 9293）与重传定时器（RFC 6298）：https://www.rfc-editor.org/rfc/rfc9293 ，https://www.rfc-editor.org/rfc/rfc6298
- ARP（RFC 826）与 ICMP（RFC 792）：https://www.rfc-editor.org/rfc/rfc826 ，https://www.rfc-editor.org/rfc/rfc792
- CIDR（RFC 4632）与 /31 点到点链路编址（RFC 3021）：https://www.rfc-editor.org/rfc/rfc4632 ，https://www.rfc-editor.org/rfc/rfc3021
- IPv4 路由器转发与最长匹配（RFC 1812 §5.2.4.3）：https://www.rfc-editor.org/rfc/rfc1812#section-5.2.4.3
