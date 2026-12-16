---
title: "取消边界，决定了内存边界"
description: "在缓存包里用 WithoutCancel 剥掉调用方取消信号，原本是一笔干干净净的并发隔离；直到回头想给中间件里的日志对象加上 sync.Pool，才发现两件事之间藏着同一条命脉。"
pubDate: 2026-09-26
topic: "Go 运行时"
related: ["two-clocks-at-the-same-deadline", "phantom-switch", "one-request-one-log"]
draft: false
---

平时按模块拆业务代码，常会生出一种错觉：包与包之间隔着接口，各自管好自己那几百行，井水不犯河水。

前阵子写一个短链服务，却碰到一根跨了好几个包的暗线。缓存层里改了一行取消信号的传递方式，当时看着干净利落；隔了几天翻到外层的 HTTP 中间件，想给热路径上的日志对象套一层 `sync.Pool`，临动手前才发觉不对——缓存层那一剪刀，早就把这块内存划成了禁区。

## 领头的那个人先挂了电话

短链跳转最怕热点失效。一条热门链接的缓存刚过期，同时涌进来一百个并发请求，谁也不想让一百条相同的查询砸向 PostgreSQL。通常的做法是在前面架一层 `singleflight`，把同一个 key 的并发合并成一次数据库回源——类似 Java 里 Caffeine 的 `LoadingCache`，同 key 只加载一次，其余人在后面等结果。

直觉写法，是把领头请求的 `r.Context()` 直接传进数据库查询。本地自测风平浪静，可放到真实网络里很容易露馅。

一百个用户同时点开这条短链，跑在最前面的那个人三十毫秒后随手关掉网页。取消信号顺着 `r.Context()` 传进 PostgreSQL，共享回源当场中断。后面九十九个好端端的用户，既没断网也没超时，却集体收到 `context.Canceled`。领头的人先挂了电话，连带着把整条队伍的听筒都扣上了。

![singleflight 共用领头请求上下文导致 99 个正常请求连坐取消示意图](/uploads/ctx-outlives-the-pool-01.webp)

*共用领头请求的上下文，一个人提前离开就会把整队人一起取消*

管理接口里也有一样的麻烦：写操作提交数据库后刷新 Redis 缓存，要是直接沿用客户端的 `ctx`，用户一关页面，缓存刷新就会跟着中断。

## 把回源和等待拆成两条命

看清了谁连累谁，拆法并不复杂：把“共享回源的生命周期”和“每个等待者的生命周期”分开。

进 `singleflight` 之前，先拦掉已经取消的请求；进去后改用 `DoChan`，每个等待者自己用 `select` 守着 `ctx.Done()` 和结果通道——谁断网谁立刻脱身，不在槽位上空等。至于真正查库的共享回源，则用 `context.WithoutCancel` 剥掉领头请求的取消信号，另挂一秒独立超时，不借用外层请求的超时时间：

```go
ch := g.DoChan(key, func() (any, error) {
    fetchCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), r.fetchTimeout)
    defer cancel()
    return r.readStore(fetchCtx)
})
```

没图省事直接传 `context.Background()`，是因为 Go 的 `context.Context` 把两件事揉在了一起：它既是取消令牌，又是请求级的值载体，像取消信号叠加上 Java 的 `ThreadLocal` 或 `ScopedValue`，只是不绑线程，得作为第一个参数一层层显式往下传。`WithoutCancel` 只剪断取消信号和截止时间，原样保留挂在里面的 Trace 和日志事件。就算领头请求早早离开，回源查库的来龙去脉依然留得住。

合上缓存包的文件，当时心里挺踏实，觉得这道并发边界收拾得够干净了。

## 剪断的，不止是取消信号

隐患是在另一个包里浮出水面的。

HTTP 中间件会为每个请求建一个 288 字节的 `RequestEvent`，挂进 `ctx` 里一路传下去，沿途往里写属性，请求结束时输出日志。同一个中间件里，还包着一个截获状态码的 `statusWriter`。

后来排查热路径分配，盯着这两个对象看了一会儿，手又痒了。每个请求都要分配 288 字节，看着实在太适合塞进 `sync.Pool`——进 `ServeHTTP` 时借出来，退出前 `defer` 清空归还，省事又省 GC。

可真把两条执行路径画到同一张草稿纸上，手立刻停住了。

![HTTP Handler 退出后 statusWriter 与 RequestEvent 的生命周期对比](/uploads/ctx-outlives-the-pool-02.webp)

*留在调用栈里的能回池，跟着 ctx 走出去的就别碰 sync.Pool*

回到那个三十毫秒关掉网页的领头用户。因为用了 `DoChan` 和 `select`，他的 HTTP Handler 收到取消后立刻脱身，`ServeHTTP` 随即退出。如果此时把 `RequestEvent` 归还给 `sync.Pool`，它很快就会被分给下一个请求。

可后台那个查库协程还没停。它捏着 `WithoutCancel` 派生的 `fetchCtx`，正独立跑着一秒超时，手里攥的依然是同一份 `RequestEvent`。等查库返回，它照常往里写属性。池子外面的人还在写，池子里面的人已经把它当新纸发给了新请求——碰上竞态检测是 Data Race，落到线上就是跨租户串日志，把甲租户的回源记录写进乙租户的请求里。

反过来看 `statusWriter`，它从不进 `ctx`，生命周期严格等于这一次 `ServeHTTP`。Handler 退出那一刻，再没有别处代码摸得到它，放进 `sync.Pool` 便安安稳稳。

一个对象能不能池化，从来不取决于它占了多少字节，判断标准只有一句：它会不会被带出当前调用栈。

## 边界总在看不见的地方连着

平时提防 `sync.Pool`，多半盯着眼皮底下的毛病：归还前忘了清空字段，或者对象被 GC 扫得太勤。那些错藏在同一个文件里，多看两眼总能揪出来。

难防的是跨包的因果。缓存层为了隔离故障写下一句 `WithoutCancel`，看似只改了取消逻辑，实则拉长了整条 `ctx` 上所有附着对象的寿命。取消边界一挪，内存的生死边界也跟着往后推，原本归 Handler 说了算的回收时机，不知不觉交到了后台协程手里。

写 Go 时，把对象挂进 `ctx` 很容易，套个 `sync.Pool` 也很容易。只是在把两件事放进同一套代码前，最好先问自己一句：等这个函数退出了，那条 `ctx` 真的跟着结束了吗？
