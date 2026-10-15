"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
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
  DialogFooter,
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
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { api, errorMessage, type OidcClient } from "@/lib/api";

const emptyForm = {
  name: "",
  description: "",
  iconUrl: "",
  launchUrl: "",
  clientType: "confidential",
  redirectUris: [""],
  postLogoutRedirectUris: [] as string[],
  allowedScopes: ["openid", "profile", "email"],
  enabled: true,
};

export default function ClientsPage() {
  const [clients, setClients] = useState<OidcClient[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [editClient, setEditClient] = useState<OidcClient | null>(null);
  const [toggleClient, setToggleClient] = useState<OidcClient | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [form, setForm] = useState({ ...emptyForm });
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listClients({
        page,
        pageSize: 20,
        query: query || undefined,
        status: status === "all" ? undefined : status,
      });
      setClients(res.data);
      setTotal(res.meta.total);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [page, query, status]);

  useEffect(() => {
    load();
  }, [load]);

  async function submitCreate() {
    setSubmitting(true);
    setFieldErrors({});
    try {
      const res = await api.createClient({
        name: form.name.trim(),
        description: form.description.trim() || undefined,
        iconUrl: form.iconUrl.trim() || undefined,
        launchUrl: form.launchUrl.trim(),
        clientType: form.clientType,
        redirectUris: form.redirectUris.map((v) => v.trim()).filter(Boolean),
        postLogoutRedirectUris: form.postLogoutRedirectUris.map((v) => v.trim()).filter(Boolean),
        allowedScopes: form.allowedScopes,
        enabled: form.enabled,
      });
      setCreateOpen(false);
      setForm({ ...emptyForm, redirectUris: [""] });
      if (res.data.clientSecret) setSecret(res.data.clientSecret);
      toast.success("应用创建成功");
      load();
    } catch (err) {
      const fields =
        err && typeof err === "object" && "fieldErrors" in err
          ? ((err as { fieldErrors?: Record<string, string> }).fieldErrors ?? {})
          : {};
      setFieldErrors(fields);
      toast.error(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmToggle() {
    if (!toggleClient) return;
    setSubmitting(true);
    try {
      if (toggleClient.status === "active") {
        await api.disableClient(toggleClient.clientId);
        toast.success("应用已停用");
      } else {
        await api.enableClient(toggleClient.clientId);
        toast.success("应用已启用");
      }
      setToggleClient(null);
      load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function rotate(client: OidcClient) {
    try {
      const res = await api.rotateSecret(client.clientId);
      setSecret(res.data.clientSecret);
      toast.success("密钥已轮换");
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">OIDC 应用</h1>
          <p className="text-sm text-muted-foreground">登记业务平台客户端与回调地址</p>
        </div>
        <Button
          onClick={() => {
            setForm({ ...emptyForm, redirectUris: [""] });
            setCreateOpen(true);
          }}
        >
          新建应用
        </Button>
      </div>

      <Card>
        <CardContent className="flex flex-wrap items-end gap-3 pt-6">
          <div className="w-64 space-y-2">
            <Label>搜索</Label>
            <Input
              placeholder="应用名称 / Client ID"
              defaultValue={query}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  setPage(1);
                  setQuery((e.target as HTMLInputElement).value);
                }
              }}
            />
          </div>
          <div className="w-40 space-y-2">
            <Label>状态</Label>
            <Select
              value={status}
              onValueChange={(v) => {
                setStatus(v);
                setPage(1);
              }}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部</SelectItem>
                <SelectItem value="active">启用</SelectItem>
                <SelectItem value="disabled">停用</SelectItem>
              </SelectContent>
            </Select>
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
          ) : clients.length === 0 ? (
            <div className="py-10 text-center text-sm text-muted-foreground">暂无应用</div>
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>名称</TableHead>
                    <TableHead>Client ID</TableHead>
                    <TableHead>类型</TableHead>
                    <TableHead>启动地址</TableHead>
                    <TableHead>状态</TableHead>
                    <TableHead>更新时间</TableHead>
                    <TableHead>操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {clients.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell>{c.name}</TableCell>
                      <TableCell className="font-mono text-xs">{c.clientId}</TableCell>
                      <TableCell>
                        <Badge variant="outline">{c.clientType}</Badge>
                      </TableCell>
                      <TableCell className="max-w-[220px] truncate text-xs text-muted-foreground">
                        {c.launchUrl}
                      </TableCell>
                      <TableCell>
                        <Badge variant={c.status === "active" ? "default" : "secondary"}>
                          {c.status === "active" ? "启用" : "停用"}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {new Date(c.updatedAt).toLocaleString()}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setEditClient(c);
                              setForm({
                                name: c.name,
                                description: c.description ?? "",
                                iconUrl: c.iconUrl ?? "",
                                launchUrl: c.launchUrl,
                                clientType: c.clientType,
                                redirectUris:
                                  c.redirectUris.length > 0 ? [...c.redirectUris] : [""],
                                postLogoutRedirectUris: [...c.postLogoutRedirectUris],
                                allowedScopes: [...c.allowedScopes],
                                enabled: c.status === "active",
                              });
                            }}
                          >
                            编辑
                          </Button>
                          {c.clientType === "confidential" ? (
                            <Button size="sm" variant="outline" onClick={() => rotate(c)}>
                              轮换密钥
                            </Button>
                          ) : null}
                          <Button
                            size="sm"
                            variant={c.status === "active" ? "destructive" : "default"}
                            onClick={() => setToggleClient(c)}
                          >
                            {c.status === "active" ? "停用" : "启用"}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <div className="mt-4 text-sm text-muted-foreground">共 {total} 条</div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Create */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>新建 OIDC 应用</DialogTitle>
            <DialogDescription>
              Redirect URI 必须精确登记。Confidential 客户端创建后会显示一次性密钥。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2">
              <Label>应用名称</Label>
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label>描述</Label>
              <Textarea
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label>门户启动地址（HTTPS）</Label>
              <Input
                value={form.launchUrl}
                onChange={(e) => setForm({ ...form, launchUrl: e.target.value })}
                placeholder="https://app.example.com"
              />
              {fieldErrors.launchUrl ? (
                <p className="text-sm text-destructive">{fieldErrors.launchUrl}</p>
              ) : null}
            </div>
            <div className="space-y-2">
              <Label>客户端类型</Label>
              <Select
                value={form.clientType}
                onValueChange={(v) => setForm({ ...form, clientType: v })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="confidential">confidential</SelectItem>
                  <SelectItem value="public">public</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Redirect URI 列表</Label>
              {form.redirectUris.map((uri, index) => (
                <div key={index} className="flex gap-2">
                  <Input
                    value={uri}
                    onChange={(e) => {
                      const next = [...form.redirectUris];
                      next[index] = e.target.value;
                      setForm({ ...form, redirectUris: next });
                    }}
                    placeholder="https://app.example.com/callback"
                  />
                  {form.redirectUris.length > 1 ? (
                    <Button
                      variant="outline"
                      type="button"
                      onClick={() =>
                        setForm({
                          ...form,
                          redirectUris: form.redirectUris.filter((_, i) => i !== index),
                        })
                      }
                    >
                      删除
                    </Button>
                  ) : null}
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setForm({ ...form, redirectUris: [...form.redirectUris, ""] })}
              >
                新增回调地址
              </Button>
            </div>
            <div className="flex items-center justify-between">
              <Label>启用</Label>
              <Switch
                checked={form.enabled}
                onCheckedChange={(v) => setForm({ ...form, enabled: v })}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              取消
            </Button>
            <Button onClick={submitCreate} disabled={submitting}>
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit */}
      <Dialog open={!!editClient} onOpenChange={(v) => !v && setEditClient(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>编辑应用</DialogTitle>
            <DialogDescription>Client ID 不可修改。</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2">
              <Label>Client ID</Label>
              <Input value={editClient?.clientId ?? ""} disabled />
            </div>
            <div className="space-y-2">
              <Label>应用名称</Label>
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label>启动地址</Label>
              <Input
                value={form.launchUrl}
                onChange={(e) => setForm({ ...form, launchUrl: e.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label>Redirect URI</Label>
              {form.redirectUris.map((uri, index) => (
                <Input
                  key={index}
                  value={uri}
                  onChange={(e) => {
                    const next = [...form.redirectUris];
                    next[index] = e.target.value;
                    setForm({ ...form, redirectUris: next });
                  }}
                />
              ))}
            </div>
            <div className="flex items-center justify-between">
              <Label>启用</Label>
              <Switch
                checked={form.enabled}
                onCheckedChange={(v) => setForm({ ...form, enabled: v })}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditClient(null)}>
              取消
            </Button>
            <Button
              disabled={submitting}
              onClick={async () => {
                if (!editClient) return;
                setSubmitting(true);
                try {
                  await api.updateClient(editClient.clientId, {
                    name: form.name.trim(),
                    description: form.description.trim(),
                    iconUrl: form.iconUrl.trim(),
                    launchUrl: form.launchUrl.trim(),
                    redirectUris: form.redirectUris.map((v) => v.trim()).filter(Boolean),
                    allowedScopes: form.allowedScopes,
                    enabled: form.enabled,
                  });
                  setEditClient(null);
                  toast.success("应用已更新");
                  load();
                } catch (err) {
                  toast.error(errorMessage(err));
                } finally {
                  setSubmitting(false);
                }
              }}
            >
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!toggleClient} onOpenChange={(v) => !v && setToggleClient(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {toggleClient?.status === "active" ? "停用应用" : "启用应用"}
            </DialogTitle>
            <DialogDescription>
              {toggleClient?.status === "active"
                ? "停用后不再出现在门户，且拒绝新的授权请求。"
                : "启用后恢复显示与授权。"}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setToggleClient(null)}>
              取消
            </Button>
            <Button onClick={confirmToggle} disabled={submitting}>
              确认
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!secret} onOpenChange={(v) => !v && setSecret(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>客户端密钥</DialogTitle>
            <DialogDescription>仅展示一次，请立即复制保存。</DialogDescription>
          </DialogHeader>
          <div className="rounded-md border bg-muted px-3 py-3 font-mono text-sm break-all">
            {secret}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                navigator.clipboard.writeText(secret ?? "");
                toast.success("已复制");
              }}
            >
              复制
            </Button>
            <Button onClick={() => setSecret(null)}>关闭</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
