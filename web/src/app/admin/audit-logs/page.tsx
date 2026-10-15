"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { api, errorMessage, type AuditEvent } from "@/lib/api";

export default function AuditLogsPage() {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(50);
  const [eventType, setEventType] = useState("all");
  const [outcome, setOutcome] = useState("all");
  const [target, setTarget] = useState("");
  const [from, setFrom] = useState(() =>
    new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
  );
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<AuditEvent | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listAuditLogs({
        page,
        pageSize,
        from: from ? `${from}T00:00:00.000Z` : undefined,
        to: to ? `${to}T23:59:59.999Z` : undefined,
        eventType: eventType === "all" ? undefined : eventType,
        outcome: outcome === "all" ? undefined : outcome,
        target: target || undefined,
      });
      setEvents(res.data);
      setTotal(res.meta.total);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, from, to, eventType, outcome, target]);

  useEffect(() => {
    load();
  }, [load]);

  function exportCsv() {
    const url = api.exportAuditCsvUrl({
      from: `${from}T00:00:00.000Z`,
      to: `${to}T23:59:59.999Z`,
    });
    window.open(url, "_blank", "noopener,noreferrer");
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">审计记录</h1>
          <p className="text-sm text-muted-foreground">查询认证与管理操作的安全事件</p>
        </div>
        <Button variant="outline" onClick={exportCsv}>
          导出 CSV
        </Button>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle>筛选</CardTitle>
          <CardDescription>默认最近 7 天，最大 90 天</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-3 lg:grid-cols-5">
          <div className="space-y-2">
            <Label>开始日期</Label>
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label>结束日期</Label>
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label>事件类型</Label>
            <Select value={eventType} onValueChange={setEventType}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部</SelectItem>
                <SelectItem value="auth.login.success">登录成功</SelectItem>
                <SelectItem value="auth.login.failure">登录失败</SelectItem>
                <SelectItem value="auth.logout">登出</SelectItem>
                <SelectItem value="user.create">创建用户</SelectItem>
                <SelectItem value="user.password.reset">重置密码</SelectItem>
                <SelectItem value="oidc.client.create">创建应用</SelectItem>
                <SelectItem value="oidc.authorize.success">授权成功</SelectItem>
                <SelectItem value="oidc.token.issued">签发令牌</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>结果</Label>
            <Select value={outcome} onValueChange={setOutcome}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部</SelectItem>
                <SelectItem value="success">成功</SelectItem>
                <SelectItem value="failure">失败</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>目标</Label>
            <Input
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              placeholder="目标账号 / Client ID"
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="pt-6">
          {error ? (
            <div className="flex items-center justify-between rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              <span>{error}</span>
              <Button variant="outline" size="sm" onClick={load}>
                重试
              </Button>
            </div>
          ) : loading ? (
            <div className="py-8 text-center text-sm text-muted-foreground">加载中...</div>
          ) : events.length === 0 ? (
            <div className="py-10 text-center text-sm text-muted-foreground">无记录</div>
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>时间</TableHead>
                    <TableHead>事件</TableHead>
                    <TableHead>目标</TableHead>
                    <TableHead>结果</TableHead>
                    <TableHead>来源 IP</TableHead>
                    <TableHead>摘要</TableHead>
                    <TableHead></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {events.map((e) => (
                    <TableRow key={e.id}>
                      <TableCell className="text-xs">
                        {new Date(e.occurredAt).toLocaleString()}
                      </TableCell>
                      <TableCell className="font-mono text-xs">{e.eventType}</TableCell>
                      <TableCell className="max-w-[160px] truncate text-xs">
                        {e.targetId ?? "-"}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={e.outcome === "success" ? "default" : "destructive"}
                        >
                          {e.outcome}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs">{e.sourceIp ?? "-"}</TableCell>
                      <TableCell className="max-w-[200px] truncate text-xs text-muted-foreground">
                        {e.summary ?? "-"}
                      </TableCell>
                      <TableCell>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            try {
                              const res = await api.getAuditLog(e.id);
                              setDetail(res.data);
                            } catch {
                              setDetail(e);
                            }
                          }}
                        >
                          详情
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>

              <div className="mt-4 flex items-center justify-between text-sm text-muted-foreground">
                <div>
                  共 {total} 条 · 第 {page} 页
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => p - 1)}
                  >
                    上一页
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page * pageSize >= total}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    下一页
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!detail} onOpenChange={(v) => !v && setDetail(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>审计事件详情</DialogTitle>
            <DialogDescription>不包含密码、密钥、令牌等敏感信息。</DialogDescription>
          </DialogHeader>
          {detail ? (
            <div className="space-y-2 text-sm">
              <div>
                <span className="text-muted-foreground">事件 ID：</span>
                <span className="font-mono text-xs">{detail.id}</span>
              </div>
              <div>
                <span className="text-muted-foreground">时间：</span>
                {new Date(detail.occurredAt).toLocaleString()}
              </div>
              <div>
                <span className="text-muted-foreground">类型：</span>
                {detail.eventType}
              </div>
              <div>
                <span className="text-muted-foreground">结果：</span>
                {detail.outcome}
              </div>
              <div>
                <span className="text-muted-foreground">操作人：</span>
                {detail.actorUserId ?? "-"}
              </div>
              <div>
                <span className="text-muted-foreground">目标：</span>
                {detail.targetType ?? "-"} / {detail.targetId ?? "-"}
              </div>
              <div>
                <span className="text-muted-foreground">请求 ID：</span>
                <span className="font-mono text-xs">{detail.requestId ?? "-"}</span>
              </div>
              <div>
                <span className="text-muted-foreground">摘要：</span>
                {detail.summary ?? "-"}
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
