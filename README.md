<div align="center">

<a href="https://dead-spin.onrender.com/"><img width="100%" src="docs/images/play.jpg" alt="空膛加注 · DEAD SPIN · 打开《空膛加注》"></a>

### [▶ 打开《空膛加注》](https://dead-spin.onrender.com/)

**3–6 人吹牛桌游　·　约 10 分钟一局　·　手机和电脑同桌**

独自试玩选「单人秒开」。和朋友玩，点「创建好友房」再复制邀请链接。

</div>

## 老 K 和红桃七，谁在吹牛？

老 K 扣了一张，报 **9 块**。红桃七扣了两张，报 **7 块**。两个人都指着对方说「这货在演」。

你手里的 3 块加一张万能牌，刚好也能报 7 块。**这轮你抓谁？**

<p align="center"><img width="100%" src="docs/images/doubt.jpg" alt="实际牌桌。白虎老 K 一张报 9，黑猫红桃七两张报 7，底池 70。"></p>

<details>
<summary><strong>掀开老 K 的牌，看看这枪响没响</strong></summary>

老 K 只扣了张 3。单张万能牌最高也只能算 4，报 9 一定在吹牛。他被你抓个正着，却躲过了这一枪。弹巢里现在有两发实弹。

<p align="center"><img width="100%" src="docs/images/spin.jpg" alt="老 K 被抓包，转轮停在空膛，实弹从一发变成两发。"></p>

要是你抓了手里有真牌的玩家，赔钱、扣枪的就是你。好几个人一起抓错？一个一个来。

</details>

## 怎么赢下这桌

1. **扣牌报价。** 每人扣 1–3 张，报 1 到 9 块。假钞和暗雷验出来都算谎报。没人拆穿你的暗雷，你还能从其他幸存者手里偷筹码。
2. **挑个人抓，或者稳一手。** 抓对领赏，抓错赔钱。输家扣枪，六孔转轮里起初只有一发实弹，每逃过一次就再加一发。
3. **拿钱进黑市。** 存活且没被抓包的人里，报价最高的赢底池，同价平分。下一轮用透视镜偷看一张，或趁别人看完后把牌换走。

活到只剩自己，直接赢。第七轮还有多人在场，就比谁的筹码多。出局后还能当幽灵，投票改下轮规则，偷看一张再发贴纸报信。至于朋友信不信你，得看你前面几轮怎么演的。

第一次玩可以先选「60 秒上手教程」。

**[发起下一桌 →](https://dead-spin.onrender.com/)**　不用注册，也不用开麦。首次打开可能需要等服务器唤醒。

<details>
<summary>看懂牌面、结算和断线重连</summary>

## 牌桌画面

- 席位绑定角色。同一房间续局、短暂掉线、AI 暂代时沿用原角色。公开报价后，可以直接点角色、席牌或报价签选人，再点击抓鬼。
- 手牌的数字和角标表示牌种。鹰、狐、虎是真钞 $1、$2、$3，红色小丑是假钞，星星是百搭牌，黑色炸弹是暗雷。红色报价筹码表示这个价格会构成吹牛。
- 转轮画面同步显示被查的牌和该次报价。跳过后可在本轮结算里展开验牌、收支和道具记录。系统开启「减少动态效果」时会省去飞牌和旋转，结果与计时保留。
- 七张 WebP 图存放在 `client/public/art/`。表情、道具和牌面图集按三列两行等分，索引见 `client/src/components/Art.tsx`。

## 连续开桌和掉线

- 人齐时由桌主点「再来一局」，保留房号、座位和节奏。有人离开时点「回原房补位」，保留原邀请码和预设 AI，重新准备。
- 断网请保留原标签页。15 秒内保留桌主权限。超时后交给在线真人，候场释放离线席位，局中由 AI 暂代。原标签页重连后接回自己的手牌与已提交的操作，桌主权限留在新桌主手中。主动离桌会放弃席位。
- 会话存在原标签页的 sessionStorage。复制链接可邀请朋友，不携带回座令牌。换设备无法恢复座位。静音偏好保存在浏览器内。
- 单进程内存房间。无人在线 3 分钟或在线闲置 45 分钟后回收，每 30 秒扫描一次。服务休眠、重启或重新发布可能丢桌，需要重新建房。免费实例冷启动时请保留等候页。

全桌一起出局时，比较最后一轮出局者的筹码，同分并列。误抓赔付按验牌前余额同时计算，结算页的净变化不含当轮底注和之后的购物。

</details>

<details>
<summary>本地运行、测试与 Render 部署</summary>

## 本地运行

使用 Node 22.18.0 和 pnpm 11.25.0，锁文件为 pnpm-lock.yaml。

```sh
npx --yes pnpm@11.25.0 install --frozen-lockfile --prod=false
pnpm dev
```

开发页为 http://localhost:5178 。也可以使用 `pnpm build && pnpm start` 访问 http://127.0.0.1:2688 。未全局安装 pnpm 时可将命令开头的 `pnpm` 换成 `npx --yes pnpm@11.25.0`。

## 生产验收

```sh
pnpm typecheck
pnpm test
pnpm sim:balance
pnpm build
pnpm exec playwright install chromium webkit
PW_CHANNEL=chromium pnpm test:e2e
PW_CHANNEL=chromium pnpm test:stage
PW_CHANNEL=chromium pnpm test:audio
PW_CHANNEL=chromium pnpm test:tables
```

- 不传 PW_CHANNEL 时使用本机 Chrome。Linux CI 通过 `playwright install --with-deps chromium webkit` 补齐系统依赖。浏览器回归直接启动本项目的生产服务，端口自动分配。
- test:e2e 包括教程、单人、四档竖屏、异常入房、换桌与重复标签、标准和极速掉线、六席不限时三连局。test:tables 额外让 3、4、5、6 席各玩三局。每席使用独立浏览器上下文。首轮完整看枪，之后通过界面跳过演出。
- test:stage 使用本地测试快照覆盖 13 种浏览器与视口组合，检查满座长昵称、换牌、商店、暗庄、多人并列及减少动态效果。真实联网结果以 test:e2e 和 test:tables 为准。
- 普通浏览器回归仅在隔离会话内关闭配乐、音效并阻断音频请求。声音测试保留原生播放时钟，把媒体设为静音并断开 Web Audio 输出，不更改系统音量、游戏默认值或玩家设置。
- test:audio 用 Chrome 和 WebKit 检查 1、2、6、9 枪受控快照、音效调度、后台恢复、静音和三次完整配乐循环，约需 2 分半钟。
- 输出位于 output/verify 和 output/acceptance，均不进入版本库。浏览器仿真通过后，上线前还应实测两台手机跨网、后台锁屏恢复、冷启动和好友首次上手。

## Render 免费单实例

[render.yaml](render.yaml) 使用单端口 HTTP 静态资源、/health 和 /ws。HTTPS 页面会选择同源 WSS，反向代理需保留 Host 并支持 WebSocket 升级。不要在同一房间使用多个进程或多副本。

Render Blueprint 的构建和启动命令与本地生产验收一致。

```sh
npx --yes pnpm@11.25.0 install --frozen-lockfile --prod=false && npx --yes pnpm@11.25.0 run build
NODE_ENV=production node dist-server/server/index.js
```

服务监听平台传入的 PORT，主机为 0.0.0.0。健康检查路径为 /health。CI 仅做回归检查，不包含发布步骤。

</details>

---

<p align="center">换一桌　·　<a href="https://github.com/Eamon857/blind-skies">盲空 · 双人空战</a>　 / 　<a href="https://github.com/Eamon857/turn-the-wick">拨灯见鬼 · 暗牌竞价</a></p>
