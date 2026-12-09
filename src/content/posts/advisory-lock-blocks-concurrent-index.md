---
title: "一把连表都没碰的等锁语句，怎么把在线建索引卡死了"
description: "给并行集成测试加上 PostgreSQL 咨询锁排队，结果一碰上迁移里的 CREATE INDEX CONCURRENTLY 就死锁超时。原因藏在一句连表都没碰的 SELECT 所占着的虚拟事务里。"
pubDate: 2026-12-07
topic: "数据库"
related: ["superuser-explain-illusion", "zero-hot-update-comment", "removing-buckets-made-it-faster"]
draft: false
---

`go test ./...` 默认会并行跑多个包。如果几个包的集成测试共用同一份本地测试库，每个包一进来都要清表、跑迁移、灌数据，不加协调的话很快就会撞在一起。

最初的解决办法很朴素：在测试入口向 PostgreSQL 借一把会话级咨询锁——专门从连接池拿一条独立连接，执行一句 `SELECT pg_advisory_lock($1)`，让后来的包安安静静堵在门外排队，等前面那个包测完解锁、关掉连接，下一个再进场。

最初看着挺稳妥，结果一跑全量测试，迁移包里的 `CREATE INDEX CONCURRENTLY` 频频在 `lock_timeout` 处报错退出。

盯着报错日志愣了一会儿，怎么也想不通：在线建索引不是专门用来避免阻塞读写的吗？何况门外排队的那个测试包正卡在 `pg_advisory_lock` 上一动不动，连一张业务表的边都没沾过，凭什么能把库里的建索引给卡死？

## 没碰表，不等于没占事务

把 PostgreSQL 排查锁等待的视图翻开对照了一遍，才看明白环路是在哪一环悄悄闭上的。

普通的 `CREATE INDEX` 省事，但会在建索引期间锁住整张表的写入；`CREATE INDEX CONCURRENTLY` 为了让线上业务照常读写，把建索引拆成了两遍扫表。两遍扫描之前，它分别只等待触碰过这张表的写入事务；可到了第二遍扫描结束、把索引正式标记为有效之前，它必须跨全库等一次——通过 `VirtualXID` 等待当前数据库里所有持有更早活跃快照的事务全部结束，确认不会有旧快照漏看新写入的索引项。

偏偏 PostgreSQL 里，一条正在执行的单句 `SELECT` 哪怕压根没写 `BEGIN`，也一粒业务表数据都没碰，在执行期间一样运行在隐式事务里，同时占着一个活跃的 `VirtualXID` 和语句快照。

问题就出在这儿。

![pg_advisory_lock 与 CREATE INDEX CONCURRENTLY 经由 VirtualXID 互锁示意图](/uploads/advisory-lock-blocks-concurrent-index-01.webp)

*一个握着咨询锁等旧快照结束，一个占着活跃快照等咨询锁放开*

测试包 A 先一步在一条独立连接上拿到了咨询锁，接着用池里的另一条连接在测试库里跑迁移脚本，走到 `CREATE INDEX CONCURRENTLY` 的最后等待阶段；几乎同一时间，测试包 B 已经发出了阻塞式的 `SELECT pg_advisory_lock($1)`，正老老实实挂在服务端等锁。

于是两头僵住了：包 A 里的在线建索引盯着包 B 身上那个更早挂起的活跃 `VirtualXID` 与快照，不肯往下走；包 B 占着这条正在执行的语句，死等包 A 测完释放咨询锁。而且因为咨询锁和建索引分属两条独立连接，环路是在 Go 进程这边闭上的，PostgreSQL 自带的死锁检测器根本看不见这条跨会话循环，不会在一秒内主动拆锁，两头只能硬扛，直到 `lock_timeout` 到点把建索引强行掐断。

## 把阻塞等，换成短轮询退回 idle

把这层缘由理顺之后，改法其实笨拙得很，无非是不再让它堵在库里干等。

既然死结在于等锁期间连接一直停在语句执行中、占着活跃的 `VirtualXID` 不放，那就不要让它阻塞在数据库里等。把 `pg_advisory_lock` 换成非阻塞的 `pg_try_advisory_lock`，在 Go 侧每 25 毫秒轮询一次：

```go
func holdTestDBLock(ctx context.Context, tryLock func(context.Context) (bool, error), ...) {
    for {
        acquired, err := tryLock(ctx) // SELECT pg_try_advisory_lock($1)
        if err != nil {
            ...
        }
        if acquired {
            return releaseFn, nil
        }
        select {
        case <-ctx.Done():
            return nil, ctx.Err()
        case <-ticker.C: // 25ms 后再试，期间连接处于 idle
        }
    }
}
```

每次 `pg_try_advisory_lock` 拿到 `false` 就当场返回，这条单句隐式事务立刻结束，连接干净地退回到 `idle` 状态，手上不再占着任何 `VirtualXID`。

![改用 pg_try_advisory_lock 短轮询让连接退回 idle 解开互锁示意图](/uploads/advisory-lock-blocks-concurrent-index-02.webp)

*拿不到锁立刻返回退回 idle，在线建索引不再受阻，放锁后下一拍即可接手*

如此一来，包 A 在库里跑 `CREATE INDEX CONCURRENTLY` 或 `DROP INDEX CONCURRENTLY` 时，扫一眼同库里并没有挂着不放的旧事务，便不再被拦住；等包 A 测完解锁，包 B 下一次 25 毫秒轮询一到，随即拿锁进场。为了防止日后谁又顺手改回阻塞写法，也补了一条集成测试：特意起一个等待者连上去轮询，同时在持锁方设置短 `lock_timeout` 现场跑一遍 `CREATE` 和 `DROP INDEX CONCURRENTLY`，确认它不会再被卡住。

## 看着“什么也没做”，未必真无害

平常排障时，眼睛总是下意识盯住那些显眼的 `UPDATE`、`DELETE` 和 `FOR UPDATE`，总觉得只要没动表、没开显式事务，站在旁边等一等总归不会碍着谁。

可数据库内核里，一条卡在服务端还没返回的单句 `SELECT`，同样占着一个活生生的事务槽位；平时风平浪静看不出痕迹，偏偏一撞上 `CONCURRENTLY` 这类依赖全局快照推进的机制，就会把原本不相干的两条路绊在一起。

排查这类毛病的时候，别急着信直觉里的“它什么都没碰”，翻一眼 `pg_stat_activity` 看看那条连接究竟是 `active` 还是 `idle`，往往比猜半天管用得多。
