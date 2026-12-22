---
title: "Nginx 一句 Host $host，把非标端口的同源 POST 判成了跨站"
description: "Nginx 反向代理里最常见的 proxy_set_header Host $host 会静默剥掉非标准端口号；落到 Go 1.25+ 标准库 net/http.CrossOriginProtection 的 Origin 与 Host 比对分支时，同源写请求就会直接被拦成 403。"
pubDate: 2026-12-22
topic: "工程实践"
keywords: ["Nginx", "CrossOriginProtection", "CSRF", "http_host"]
related: ["spa-fallback-ate-my-405", "no-response-envelope", "rules-in-scripts-not-docs"]
draft: false
---

给一个 Go 写的短链服务补齐真实反向代理验证时，我在前面套了一层 Nginx 容器，宿主机映射到一个非标准端口（比如 `:28088`）。`GET` 查询、静态页和跳转一路畅通，结果一发同源的 `POST` 或 `PUT` 写请求，后端直接回了个 `403 Forbidden`，日志里挂着一条 CSRF 拦截错误。

请求的来源地址和访问地址明明一模一样，连端口都丝毫不差。问题既不在前端，也不在会话 Cookie，而在 Nginx 配置里那句几乎每个反向代理模板都会写的 `proxy_set_header Host $host;`。

## 端口是在代理层丢掉的

这个服务用了 Go 1.25 标准库新增的 `net/http.CrossOriginProtection` 做 CSRF 防护，不发额外的令牌，也不用引第三方中间件。翻开标准库源码 `net/http/csrf.go`，`Check` 方法的逻辑很短，按顺序分三步：

1. `GET`、`HEAD`、`OPTIONS` 这些安全方法直接放行。
2. 检查 `Sec-Fetch-Site` 请求头：值是 `same-origin` 或 `none` 就放行，是其他非空值（比如 `cross-site`）就直接拒掉。
3. 只有当请求里**没有** `Sec-Fetch-Site` 时，才会落到 `Origin` 校验分支：如果 `Origin` 存在，就用 `url.Parse` 解析它，再拿解析结果的 `Host` 去和请求的 `req.Host` 做字面相等比对：

```go
if o, err := url.Parse(origin); err == nil && o.Host == req.Host {
    return nil
}
```

缝隙就出在这一行 `o.Host == req.Host` 上。

在 Go 的 `net/url` 里，`o.Hostname()` 会去掉端口，而 `o.Host` 会保留端口。当客户端向 `http://10.0.0.5:28088` 发起一次同源 `POST`，发到 Nginx 入口的请求头长这样：

```http
POST /api/v1/auth/login HTTP/1.1
Host: 10.0.0.5:28088
Origin: http://10.0.0.5:28088
```

可经过 Nginx 里那句 `proxy_set_header Host $host;` 之后，转发到 Go 上游的请求头变成了这样：

```http
POST /api/v1/auth/login HTTP/1.1
Host: 10.0.0.5
Origin: http://10.0.0.5:28088
```

`Origin` 原封不动地透传过去了，`Host` 里的 `:28088` 却被 Nginx 静默削掉了。于是 Go 拿到手的 `o.Host` 是 `"10.0.0.5:28088"`，`req.Host` 却是 `"10.0.0.5"`，两者不等，标准库立刻按跨站请求返回 `403`，报错原文是 `Sec-Fetch-Site is missing, and Origin does not match Host`。

## 为什么平时开发和线上 443 都藏得住

这行配置在项目里躺了挺久，单元测试和本地联调一路全绿，直到拉起真实容器反代走非标端口才暴露，原因在于触发它需要两个条件同时凑齐。

- **标准端口会盖住它**：走 `https://example.com`（443）或 `http://example.com`（80）时，浏览器在 `Origin` 和 `Host` 里都会省略默认端口。`$host` 剥不剥端口，结果都是 `example.com`，两边刚好对得上。
- **`localhost` 和 HTTPS 也会盖住它**：按照 W3C Fetch Metadata 规范，浏览器只在「潜在可信来源」（HTTPS，以及 `localhost`、`127.0.0.1`、`[::1]` 这些回环地址）下发送 `Sec-Fetch-Site` 请求头。平时本机跑 `http://127.0.0.1:28088`，现代浏览器会自动带上 `Sec-Fetch-Site: same-origin`，请求在 `Check` 的第二步就直接放行，压根走不到 `Origin` 和 `Host` 比对那一行。

一旦换到内网测试机 IP、Docker 非标映射端口加明文 HTTP（如 `http://10.0.0.5:28088`），浏览器不会发送 `Sec-Fetch-Site`，只发 `Origin`；或者遇到不发 `Sec-Fetch-Site` 的旧版浏览器、内嵌 WebView 与自动化测试客户端，请求掉进第三步，端口缺失的问题立刻浮出水面。

## `$host`、`$http_host` 和 HTTP/1.0 留下的尾巴

查 Nginx 文档能看清这两个容易混用的内置变量的差别：

- **`$host`**：按「请求行中的主机名 → `Host` 请求头 → 命中的 `server_name`」依次取值，一律转小写，并且**永远去掉端口号**。
- **`$http_host`**：直接取客户端发来的原始 `Host` 请求头字符串，客户端带了 `:28088`，它就是 `10.0.0.5:28088`。

明白差别之后，有两个看着省事的改法其实都带坑。

第一个是写成 `proxy_set_header Host $host:$server_port;`。这在容器端口映射下不成立——Nginx 在容器里监听的是 `80`，宿主机或负载均衡在外面映的是 `28088`，`$server_port` 取到的是 `80`，和外部的 `Origin` 依然对不上；哪怕直接监听 `80` 或 `443`，强行拼上 `:80` 或 `:443` 反而会把本来正常的标准端口搞挂，因为浏览器发出的 `Origin` 不带默认端口。

第二个是直接把 `$host` 替换成 `$http_host`。绝大多数客户端都没事，但如果碰上不带 `Host` 头的 HTTP/1.0 请求（比如老旧的探活脚本），`$http_host` 会求值为空字符串 `""`。Nginx 有一条很容易忽略的规则：当 `proxy_set_header` 的值求值为空串时，Nginx 会直接**删除**这个请求头，不再往上转发。

如果配置里同时开了 `proxy_http_version 1.1;`（为了给上游开 `keepalive` 长连接，如今几乎是标配），Nginx 就会把一条**没有 `Host` 头的 HTTP/1.1 请求**送到 Go 上游。Go 的 `net/http` 服务端严格遵守 HTTP/1.1 规范，收到缺 `Host` 的请求会当场回 `400 Bad Request: missing required Host header`。这也是 Nginx 官方示例当年宁愿推荐 `$host` 的原因——它至少能回退到 `server_name`，保证不空。

既要保住客户端原本的非标准端口，又要兜住 HTTP/1.0 缺少 `Host` 的空值，在 `http` 块里加四行 `map` 最干净：

```nginx
map $http_host $forwarded_host {
    ""      $host;
    default $http_host;
}
```

再把各个 `location` 里的转发头改成：

```nginx
proxy_set_header Host $forwarded_host;
```

客户端带了 `Host` 头（无论有没有非标端口），原样透传；遇到不带 `Host` 的 HTTP/1.0 请求，自动回退到 `$host`，不会向 HTTP/1.1 上游发出缺 `Host` 的残缺报文。

改完反代之后，上游业务代码也值得核对一遍：把端口放回 `req.Host` 以后，如果服务端还有按域名路由或自定义品牌域名查表的逻辑，取域名时必须先做规范化（比如用 `net.SplitHostPort` 剥掉端口），别假设 `r.Host` 永远只是裸主机名。

重新把容器反代拉起来实测了一遍：非标端口下不带 `Sec-Fetch-Site` 的同源 `POST` 恢复 `200`，伪造其他 `Origin` 的跨站 `POST` 照旧被挡在 `403`，不带 `Host` 头的 HTTP/1.0 请求也正常返回 `200`。那句到处都在抄的 `Host $host` 在只看域名的年代没什么存在感，直到上游开始拿 `Host` 和 `Origin` 做同源核对，被它悄悄扔掉的那截端口号才终于算起账来。
