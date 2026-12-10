---
title: "挂上前端兜底路由之后，API 的 405 全变成了 404"
description: "Go 1.22+ 的 ServeMux 本来会自动给错方法的 API 合成 405 和 Allow 响应头；直到把单页应用的根路由兜底挂上去，才发现整套 405 语义被悄悄吃掉了。"
pubDate: 2026-09-04
topic: "工程实践"
related: ["no-response-envelope", "rules-in-scripts-not-docs", "two-clocks-at-the-same-deadline"]
draft: false
---

用 Go 写后端的时候，我很喜欢标准库 `net/http` 从 1.22 开始补齐的方法路由。不用引第三方框架，直接写一句 `mux.Handle("POST /api/v1/auth/logout", handler)`，干净利落。更省心的是，如果调用方错用了 `GET` 或 `DELETE` 来调这个接口，`ServeMux` 会自己算清楚同路径下还注册了哪些方法，自动回一个 `405 Method Not Allowed`，还顺手把 `Allow: POST` 填进响应头。

整套控制面 API 写完跑单元测试，状态码和响应头都对得上，没出过岔子。

直到临近发布，把打包好的前端单页应用（SPA）嵌进同一个服务端二进制，在路由表最后补了一行托管静态文件和前端路由兜底的 `mux.Handle("/", s.web)`，再跑起带前端目录的冒烟测试，才碰上一件古怪的事：`GET /api/v1/auth/logout` 和 `DELETE /api/v1/capabilities` 都不再返回 `405` 了，全都变成了 `404`。

## 一条无方法的 `"/"`，把标准库的 405 吞了

回头翻了一遍 `ServeMux` 的匹配规则，才看清症结在哪。

标准库之所以能在你没写任何代码的情况下自动合成 `405`，前提是当前请求彻底没命中任何一条路由，同时路由表里又存在路径匹配、仅方法不同的模式。

可当你挂上 `mux.Handle("/", s.web)` 之后，情况变了。这条根路由为了接住所有前端页面路径，没有限定 HTTP 方法，它对所有方法和所有路径都是兜底匹配的。于是当一条 `GET /api/v1/auth/logout` 进来时，它虽然没命中精确的 `POST /api/v1/auth/logout`，却并没有落空——`ServeMux` 很老实地顺手把它交给了优先级更低、但确实匹配成功的 `"/"`。

而我们前端静态处理器为了防止把未知 API 误返回成 `index.html`，特意在开头拦了一道判断：凡是 `/api/*` 路径一概回 JSON 格式的 `404 Not Found`。两头各自做着看起来都说得通的事，合在一起却悄悄把整个 `/api/*` 命名空间的 `405` 和 `Allow` 头全吃掉了。

![Go ServeMux 挂载前端根路由兜底后吞掉 API 405 及探测还原示意图](/uploads/spa-fallback-ate-my-405-01.webp)

*无方法 `/` 兜底接走了方法失配的 API 请求，必须在落入前端处理器前反查一次真实路由*

更让人警觉的是，这件事在绝大多数单元测试里是隐身的。因为测试 API 模块时，通常不会往选项里塞一个真实的前端 `dist` 目录，`s.web` 是空的，`"/"` 压根没挂上去，所有 `405` 用例全部通过；偏偏一到带着前端构建产物的生产形态，契约就悄无声息地变了味。

## 借同一张路由表，把 405 还原回来

想通根因之后，补救并不需要重写一套路由器。

既然所有真实 API 都已经注册在同一份 `*http.ServeMux` 上，只需要在挂载前端兜底时套一层极薄的包装函数：当落进 `"/"` 的请求路径落在 `/api/*` 范围内，先别急着判 `404`，复制一份浅请求，拿常见 HTTP 方法对着同一张 `mux` 试探一遍 `mux.Handler(&probe)`：

```go
func allowedAPIMethods(mux *http.ServeMux, r *http.Request) []string {
    probe := *r
    var allowed []string
    for _, m := range apiProbeMethods {
        if m == r.Method {
            continue
        }
        probe.Method = m
        _, pat := mux.Handler(&probe)
        if pat != "" && pat != "/" {
            allowed = append(allowed, m)
        }
    }
    return allowed
}
```

只要有任何其他方法匹配到了非 `"/"` 的真实模式，就说明路径本身存在、只是调用方用错了方法——立刻写回 `Allow` 响应头，按全站统一的错误格式返回 `405 Method Not Allowed`；如果所有方法都只落回 `"/"`，才放它继续往下走，老老实实吐 `404`。

连带着，也把这条回归用例直接补进了启用真实临时 `index.html` 的单测和发布冒烟脚本里，免得以后再换路由写法时又悄悄漏掉。

## 占位最宽的兜底，最容易抢走别人的活

回头看，那条 `mux.Handle("/", s.web)` 自己其实一行也没写错。

可在一个路由表或者中间件链里，只要你放进了一张网眼最宽、什么都接的兜底网，它兜住的就绝不只是你心里想着的那一类请求——原本靠“没人认领”才能触发的默认行为，全都会在不知不觉间被它接走。上线前用最接近真实的完整装配跑一遍冒烟检查，往往就是为了揪出这种单测各自通过、拼在一起才露头的缝。
