"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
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
import { api, errorMessage, type User } from "@/lib/api";

export default function UsersPage() {
  const [users, setUsers] = useState<User[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [editUser, setEditUser] = useState<User | null>(null);
  const [resetUser, setResetUser] = useState<User | null>(null);
  const [toggleUser, setToggleUser] = useState<User | null>(null);
  const [credential, setCredential] = useState<string | null>(null);
  const [credentialAccount, setCredentialAccount] = useState("");

  const [form, setForm] = useState({
    account: "",
    name: "",
    email: "",
    isAdmin: false,
  });
  const [editForm, setEditForm] = useState({ name: "", email: "", isAdmin: false });
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listUsers({
        page,
        pageSize,
        query: query || undefined,
        status: status === "all" ? undefined : status,
      });
      setUsers(res.data);
      setTotal(res.meta.total);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, query, status]);

  useEffect(() => {
    load();
  }, [load]);

  function resetAndSearch(nextQuery = query, nextStatus = status) {
    setPage(1);
    setQuery(nextQuery);
    setStatus(nextStatus);
  }

  async function submitCreate() {
    setSubmitting(true);
    setFieldErrors({});
    try {
      const res = await api.createUser({
        account: form.account.trim(),
        name: form.name.trim(),
        email: form.email.trim() || undefined,
        isAdmin: form.isAdmin,
      });
      setCreateOpen(false);
      setForm({ account: "", name: "", email: "", isAdmin: false });
      setCredential(res.data.temporaryPassword);
      setCredentialAccount(res.data.user.account);
      toast.success("用户创建成功");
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

  async function submitEdit() {
    if (!editUser) return;
    setSubmitting(true);
    setFieldErrors({});
    try {
      await api.updateUser(editUser.id, {
        name: editForm.name.trim(),
        email: editForm.email.trim(),
        isAdmin: editForm.isAdmin,
      });
      setEditUser(null);
      toast.success("用户已更新");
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

  async function confirmReset() {
    if (!resetUser) return;
    setSubmitting(true);
    try {
      const res = await api.resetPassword(resetUser.id);
      setResetUser(null);
      setCredential(res.data.temporaryPassword);
      setCredentialAccount(res.data.account);
      toast.success("密码已重置");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmToggle() {
    if (!toggleUser) return;
    setSubmitting(true);
    try {
      if (toggleUser.status === "active") {
        await api.disableUser(toggleUser.id);
        toast.success("账号已停用");
      } else {
        await api.enableUser(toggleUser.id);
        toast.success("账号已启用");
      }
      setToggleUser(null);
      load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">用户管理</h1>
          <p className="text-sm text-muted-foreground">创建、编辑、启停员工账号并重置密码</p>
        </div>
        <Button onClick={() => setCreateOpen(true)}>新建用户</Button>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle>筛选</CardTitle>
          <CardDescription>按账号或姓名搜索，按状态过滤</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-3">
          <div className="w-64 space-y-2">
            <Label>搜索</Label>
            <Input
              placeholder="账号 / 姓名"
              defaultValue={query}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  resetAndSearch((e.target as HTMLInputElement).value, status);
                }
              }}
              onBlur={(e) => {
                if (e.target.value !== query) resetAndSearch(e.target.value, status);
              }}
            />
          </div>
          <div className="w-40 space-y-2">
            <Label>状态</Label>
            <Select value={status} onValueChange={(v) => resetAndSearch(query, v)}>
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
          <Button
            variant="outline"
            onClick={() => {
              setQuery("");
              setStatus("all");
              setPage(1);
            }}
          >
            重置
          </Button>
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
          ) : users.length === 0 ? (
            <div className="py-10 text-center">
              <div className="text-sm text-muted-foreground">暂无用户</div>
              <Button className="mt-4" onClick={() => setCreateOpen(true)}>
                新建用户
              </Button>
            </div>
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>账号</TableHead>
                    <TableHead>姓名</TableHead>
                    <TableHead>邮箱</TableHead>
                    <TableHead>状态</TableHead>
                    <TableHead>管理员</TableHead>
                    <TableHead>需改密</TableHead>
                    <TableHead>创建时间</TableHead>
                    <TableHead>操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {users.map((u) => (
                    <TableRow key={u.id}>
                      <TableCell className="font-mono text-xs">{u.account}</TableCell>
                      <TableCell>{u.name}</TableCell>
                      <TableCell>{u.email ?? "-"}</TableCell>
                      <TableCell>
                        <Badge variant={u.status === "active" ? "default" : "secondary"}>
                          {u.status === "active" ? "启用" : "停用"}
                        </Badge>
                      </TableCell>
                      <TableCell>{u.isAdmin ? "是" : "否"}</TableCell>
                      <TableCell>{u.mustChangePassword ? "是" : "否"}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {u.createdAt ? new Date(u.createdAt).toLocaleString() : "-"}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setEditUser(u);
                              setEditForm({
                                name: u.name,
                                email: u.email ?? "",
                                isAdmin: u.isAdmin,
                              });
                            }}
                          >
                            编辑
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => setResetUser(u)}>
                            重置密码
                          </Button>
                          <Button
                            size="sm"
                            variant={u.status === "active" ? "destructive" : "default"}
                            onClick={() => setToggleUser(u)}
                          >
                            {u.status === "active" ? "停用" : "启用"}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>

              <div className="mt-4 flex items-center justify-between text-sm text-muted-foreground">
                <div>
                  共 {total} 条 · 第 {page} 页
                </div>
                <div className="flex items-center gap-2">
                  <Select
                    value={String(pageSize)}
                    onValueChange={(v) => {
                      setPageSize(Number(v));
                      setPage(1);
                    }}
                  >
                    <SelectTrigger className="w-24">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="20">20</SelectItem>
                      <SelectItem value="50">50</SelectItem>
                      <SelectItem value="100">100</SelectItem>
                    </SelectContent>
                  </Select>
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

      {/* Create dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新建用户</DialogTitle>
            <DialogDescription>初始密码由系统生成，创建后请安全转交给用户。</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2">
              <Label>账号</Label>
              <Input
                value={form.account}
                onChange={(e) => setForm({ ...form, account: e.target.value })}
                placeholder="字母数字._- ，3-64 位"
              />
              {fieldErrors.account ? (
                <p className="text-sm text-destructive">{fieldErrors.account}</p>
              ) : null}
            </div>
            <div className="space-y-2">
              <Label>姓名</Label>
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
              {fieldErrors.name ? (
                <p className="text-sm text-destructive">{fieldErrors.name}</p>
              ) : null}
            </div>
            <div className="space-y-2">
              <Label>邮箱（可选）</Label>
              <Input
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
              {fieldErrors.email ? (
                <p className="text-sm text-destructive">{fieldErrors.email}</p>
              ) : null}
            </div>
            <div className="flex items-center justify-between">
              <Label>设为管理员</Label>
              <Switch
                checked={form.isAdmin}
                onCheckedChange={(v) => setForm({ ...form, isAdmin: v })}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              取消
            </Button>
            <Button onClick={submitCreate} disabled={submitting}>
              {submitting ? "创建中..." : "创建用户"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit dialog */}
      <Dialog open={!!editUser} onOpenChange={(v) => !v && setEditUser(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>编辑用户</DialogTitle>
            <DialogDescription>账号创建后不可修改。</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2">
              <Label>账号</Label>
              <Input value={editUser?.account ?? ""} disabled />
            </div>
            <div className="space-y-2">
              <Label>姓名</Label>
              <Input
                value={editForm.name}
                onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label>邮箱</Label>
              <Input
                value={editForm.email}
                onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
              />
            </div>
            <div className="flex items-center justify-between">
              <Label>管理员</Label>
              <Switch
                checked={editForm.isAdmin}
                onCheckedChange={(v) => setEditForm({ ...editForm, isAdmin: v })}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditUser(null)}>
              取消
            </Button>
            <Button onClick={submitEdit} disabled={submitting}>
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reset password confirm */}
      <Dialog open={!!resetUser} onOpenChange={(v) => !v && setResetUser(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>重置密码</DialogTitle>
            <DialogDescription>
              将为「{resetUser?.account}」生成一次性临时密码，并立即撤销其全部会话。用户下次登录必须改密。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setResetUser(null)}>
              取消
            </Button>
            <Button variant="destructive" onClick={confirmReset} disabled={submitting}>
              确认重置
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Toggle confirm */}
      <Dialog open={!!toggleUser} onOpenChange={(v) => !v && setToggleUser(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {toggleUser?.status === "active" ? "停用账号" : "启用账号"}
            </DialogTitle>
            <DialogDescription>
              {toggleUser?.status === "active"
                ? `停用后「${toggleUser?.account}」将无法登录，且现有会话会被撤销。`
                : `启用后「${toggleUser?.account}」可以重新登录。`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setToggleUser(null)}>
              取消
            </Button>
            <Button
              variant={toggleUser?.status === "active" ? "destructive" : "default"}
              onClick={confirmToggle}
              disabled={submitting}
            >
              确认
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* One-time credential */}
      <Dialog open={!!credential} onOpenChange={(v) => !v && setCredential(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>一次性凭证</DialogTitle>
            <DialogDescription>
              请立即复制并安全转交给「{credentialAccount}」。关闭后将不再展示。
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-md border bg-muted px-3 py-3 font-mono text-sm">
            {credential}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                navigator.clipboard.writeText(credential ?? "");
                toast.success("已复制");
              }}
            >
              复制
            </Button>
            <Button onClick={() => setCredential(null)}>关闭</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
