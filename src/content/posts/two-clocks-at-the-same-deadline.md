---
title: "同一点钟响的两只闹钟，差出那几微秒"
description: "给 SMTP 连接的 SetDeadline 和外层的 context.WithDeadline 填进同一个截止时刻，超时归类却还是偶尔漏网。在 Go 运行时里，同一点钟响的两只闹钟，并不是同一拍醒来的。"
pubDate: 2026-12-03
topic: "Go 运行时"
related: ["ctx-outlives-the-pool", "phantom-switch", "one-request-one-log"]
draft: false
---

如果你在床头并排放两只闹钟，都定在早上七点零分零秒，大概不会去较真哪一只先响出第一声。人耳听起来它们就是同时响的；可放在程序里，只要逻辑依赖“甲响的时候乙一定已经响过了”，那差出来的几微秒就足够让判断落空。

前阵子用 Go 标准库 `net/smtp` 封装发信组件，就碰上了这么一只慢半拍的闹钟。

## 一份截止时间，挂在两处地方

Go 的 `net/smtp` 诞生得早，方法签名里没有 `context.Context`。后台任务派发邮件时，如果上游邮件服务器卡住、或者任务本身被取消，总不能让协程一直傻等下去。

常见的桥接做法挺规整：先从配置超时和外层 `ctx.Deadline()` 里挑一个更早的时刻作为统一的 `deadline`，建连之后立刻调一次 `conn.SetDeadline(deadline)` 给底层 socket 上闹钟；再起一个小协程守着 `<-ctx.Done()`，万一外层提前手动取消，就把连接的截止时间拨到 `time.Now()`，把阻塞在读写上的 `smtp.Client` 立刻踢醒。

到了末尾给错误分类时，逻辑看着再顺不过：先看是不是 SMTP 5xx 永久错误，再查一句 `if ctxErr := ctx.Err(); ctxErr != nil`，如果有，就把错误包上 `context.DeadlineExceeded` 或 `context.Canceled` 返回给调度器，方便区分“这次是超时”还是“对端连接本身断了”。

当时没多想：`conn.SetDeadline` 和外层 `ctx` 填的明明是同一个截止时刻，socket 超时醒来的时候，`ctx.Err()` 怎么可能还没变成 `DeadlineExceeded` 呢？

## 醒得更快的那一只

跑并发超时测试的时候，偶尔还是会冒出一条意料之外的失败：明明是等到了 `ctx` 的截止时刻，函数吐回来的却是一条裸的 `i/o timeout`，外层拿 `errors.Is(err, context.DeadlineExceeded)` 一查，居然是 `false`。

顺着标准库的实现往下摸了一遍，原因其实很直白——两处虽然填了同一个时刻，走的却是 Go 运行时里两条不同的唤醒路径。

![conn.SetDeadline 与 context.WithDeadline 在同一截止时刻的微秒级竞态示意图](/uploads/two-clocks-at-the-same-deadline-01.webp)

*netpollDeadline 原地拍醒读协程，time.AfterFunc 回调却要另起协程排队调度*

两边底层都挂在 Go 的运行时定时器上，可到点后的动作并不一样。socket 这边的 `netpollDeadline` 在定时器触发时，原地同步把阻塞在 `Read` 或 `Write` 上的读协程标成可运行并直接拍醒，立刻带着 `os.ErrDeadlineExceeded` 回到了错误归类函数。

而另一边，`context.WithDeadline` 靠 `time.AfterFunc` 触发取消——到点之后还要新起一条 goroutine，再经过调度排队、拿锁，才把 `ctx.err` 置成 `context.DeadlineExceeded`；多核下两个定时器甚至未必落在同一个处理器上。两只闹钟同时响，读协程却比 `ctx.Err()` 落笔快了那么几微秒。就在这几微秒的夹缝里，业务代码抢先问了一句 `ctx.Err()`，拿到的便是一个干干净净的 `nil`。

知道差在哪里，补丁就只有五六行：如果 `ctx.Err()` 还没来得及置位，但底层报错本身是 `os.ErrDeadlineExceeded`，顺手比一眼当前时间和 `ctx.Deadline()`——只要截止时刻确实已经到了，就直接按 `context.DeadlineExceeded` 归类：

```go
if ctxErr := ctx.Err(); ctxErr != nil {
    return fmt.Errorf("%s: %w (%w)", op, ctxErr, err)
}
if errors.Is(err, os.ErrDeadlineExceeded) {
    if deadline, ok := ctx.Deadline(); ok && !time.Now().Before(deadline) {
        return fmt.Errorf("%s: %w (%w)", op, context.DeadlineExceeded, err)
    }
}
```

## 另一对更容易混为一谈的闹钟

把“socket 闹钟”和“context 闹钟”分清楚之后，顺带也会看穿另一个从 Java 转 Go 时特别容易踩的坑：`http.Server` 上的 `ReadTimeout` 和 `WriteTimeout`。

很多人习惯性把它们当成 Tomcat 的接口超时，以为配个 5 秒，handler 跑超了就会自动停下来。其实它们同样只是连接级的 socket 截止时间，到点之后只会把底层连接标成读写超时，根本不会去取消 handler 里的 `r.Context()`。一旦里面正跑着一条慢 SQL，哪怕早已过了写超时、响应注定写不回去了，数据库里的查询却浑然不觉，继续占着连接池一直跑完，访问日志甚至还可能安然记下一条成功。

真正管住处理耗时的，只能是中间件里显式套上去的 `context.WithTimeout`，让下游的数据库驱动和外部调用实实在在收到取消信号；而 `http.Server` 的连接读写超时，反倒该设得比请求时限宽出几秒，留给服务端把最后的 `504` 错误体体面地写回去。

## 填进同一个时间，不等于走在同一拍里

按顺序写惯了代码，我们总把时间想象成一条整齐对齐的刻度尺，以为两个地方写着同一个 `deadline`，到了那一毫秒就会齐步迈出同一脚。

可落进并发运行时，每一只闹钟背后都有自己那套排队和唤醒的规矩。离得越近的两个动作，越别赌它们谁一定先到；把“谁先醒来”的假设写进判断条件之前，先想想慢上几微秒的那一只如果晚了一步，门会不会正好被你关在它外面。
