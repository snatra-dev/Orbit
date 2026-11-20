"use client";

import { BellOff, BellRing, Laptop, Send, Smartphone, Trash2 } from "lucide-react";
import { useEffect, useState, useSyncExternalStore, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { removeDeviceAction, savePushSubscriptionAction, sendTestNotificationAction } from "@/server/actions/reminders";

type Device = { id: string; endpoint: string; label: string | null; lastSuccessAt: string | null; failureCount: number };

/** VAPID public key: base64url → bytes, as pushManager.subscribe wants. */
function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const padded = (base64url + "===".slice((base64url.length + 3) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

const noop = () => () => {};
const isSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const currentPermission = () => ("Notification" in window ? Notification.permission : null);

async function registration(): Promise<ServiceWorkerRegistration> {
  // Production registers the worker on load; in dev it may not exist yet.
  const existing = await navigator.serviceWorker.getRegistration("/");
  if (existing) return existing;
  await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  return navigator.serviceWorker.ready;
}

export function NotificationDevices({ publicKey, devices }: { publicKey: string | null; devices: Device[] }) {
  const [pending, startTransition] = useTransition();
  // Browser facts, read during render on the client (null while server-rendering).
  const supported = useSyncExternalStore(noop, isSupported, () => null);
  const browserPermission = useSyncExternalStore(noop, currentPermission, () => null);
  const [askedPermission, setPermission] = useState<NotificationPermission | null>(null);
  const permission = askedPermission ?? browserPermission;
  const [thisEndpoint, setThisEndpoint] = useState<string | null>(null);

  useEffect(() => {
    if (!isSupported()) return;
    navigator.serviceWorker
      .getRegistration("/")
      .then((reg) => reg?.pushManager.getSubscription())
      .then((sub) => setThisEndpoint(sub?.endpoint ?? null))
      .catch(() => undefined);
  }, []);

  const enable = () =>
    startTransition(async () => {
      if (!publicKey) return;
      try {
        const result = await Notification.requestPermission();
        setPermission(result);
        if (result !== "granted") {
          toast.error("Notifications are blocked for this site. Allow them in the browser's site settings, then try again.");
          return;
        }
        const reg = await registration();
        const sub =
          (await reg.pushManager.getSubscription()) ??
          (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
        const json = sub.toJSON();
        const res = await savePushSubscriptionAction({ endpoint: json.endpoint, keys: json.keys, userAgent: navigator.userAgent });
        if (!res.ok) throw new Error(res.error);
        setThisEndpoint(sub.endpoint);
        toast.success("Notifications are on for this device");
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Couldn't switch notifications on");
      }
    });

  const remove = (device: Device) =>
    startTransition(async () => {
      if (device.endpoint === thisEndpoint) {
        const reg = await navigator.serviceWorker.getRegistration("/");
        await (await reg?.pushManager.getSubscription())?.unsubscribe().catch(() => undefined);
        setThisEndpoint(null);
      }
      const res = await removeDeviceAction({ id: device.id });
      if (!res.ok) toast.error(res.error);
    });

  const test = () =>
    startTransition(async () => {
      const res = await sendTestNotificationAction();
      if (!res.ok) toast.error(res.error);
      else if (res.data.delivered) toast.success(`Sent to ${res.data.delivered} device${res.data.delivered === 1 ? "" : "s"}`);
      else toast.error("No device accepted it. Remove and re-add this device, then try again.");
    });

  if (!publicKey) {
    return (
      <p className="text-sm text-muted-foreground">
        Not set up yet: add the VAPID keys to <code className="rounded bg-muted px-1">.env.local</code> (
        <code className="rounded bg-muted px-1">docs/SETUP.md</code>, Phase 5) and restart the app.
      </p>
    );
  }

  const onThisDevice = thisEndpoint !== null && devices.some((d) => d.endpoint === thisEndpoint);

  return (
    <div className="space-y-4">
      {supported === false ? (
        <p className="text-sm text-muted-foreground">
          This browser can&apos;t receive notifications. On an iPhone, add {"the app"} to the Home Screen first and open it
          from there.
        </p>
      ) : onThisDevice ? (
        <p className="flex items-center gap-2 text-sm">
          <BellRing className="size-4 text-primary" aria-hidden /> Notifications are on for this device.
        </p>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <BellOff className="size-4" aria-hidden />
            {permission === "denied" ? "Blocked in this browser's site settings." : "Off on this device."}
          </p>
          <Button onClick={enable} disabled={pending || supported === null}>
            <BellRing /> Turn on notifications here
          </Button>
        </div>
      )}

      {devices.length ? (
        <ul className="divide-y rounded-xl border">
          {devices.map((d) => {
            const phone = /Android|iPhone/.test(d.label ?? "");
            const Icon = phone ? Smartphone : Laptop;
            return (
              <li key={d.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 truncate">
                  {d.label ?? "Device"}
                  {d.endpoint === thisEndpoint ? <span className="text-muted-foreground"> · this one</span> : null}
                  {d.failureCount > 2 ? <span className="text-destructive"> · not reachable lately</span> : null}
                </span>
                <Button variant="ghost" size="icon-sm" aria-label={`Remove ${d.label ?? "device"}`} disabled={pending} onClick={() => remove(d)}>
                  <Trash2 />
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          Android: if reminders arrive late, set Chrome&apos;s battery use to “Unrestricted” (Settings → Apps → Chrome →
          Battery).
        </p>
        <Button variant="outline" onClick={test} disabled={pending || devices.length === 0}>
          <Send /> Send test notification
        </Button>
      </div>
    </div>
  );
}
