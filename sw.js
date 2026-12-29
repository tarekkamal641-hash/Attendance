// Service worker: تحديث تلقائي للتطبيق + إشعارات الموبايل (Web Push)
// config.js بيعرّف window.APPS_SCRIPT_URL؛ جوه الـ service worker مفيش window فبنعمله اسم بديل لنفس الـ self
self.window = self;
try { importScripts("config.js"); } catch (e) {}

var CACHE = "asret-v17";
var SHELL = ["./", "index.html", "config.js"];

self.addEventListener("install", function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      return Promise.all(SHELL.map(function (u) {
        return c.add(new Request(u, { cache: "reload" })).catch(function () {});
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (ks) {
      var old = ks.filter(function (k) { return k !== CACHE; });
      return Promise.all(old.map(function (k) { return caches.delete(k); }))
        .then(function () { return self.clients.claim(); })
        .then(function () { if (old.length) { updated = true; return notifyUpdate_(); } });
    })
  );
});

// بيبلّغ الصفحات المفتوحة إن فيه نسخة جديدة من التطبيق اتحمّلت (بيظهر شريط "تحديث")
function notifyUpdate_() {
  return self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (cs) {
    cs.forEach(function (c) { try { c.postMessage({ type: "app-updated" }); } catch (e) {} });
  });
}

// لو الرسالة اتبعتت قبل ما الصفحة تجهز بتضيع، فالصفحة لما تجهز أو ترجع من الخلفية بتسأل تاني
var updated = false;

// بيجيب أحدث صفحة من النت ويقارنها بالمحفوظة، ولو اتغيرت يحفظها ويبلّغ
function refreshPage_(cache, key, old) {
  return fetch(key, { cache: "no-cache" }).then(function (res) {
    if (!res.ok || res.redirected) return res;
    var copy = res.clone();
    return Promise.all([old ? old.text() : null, res.clone().text()]).then(function (t) {
      return cache.put(key, copy).then(function () {
        if (t[0] !== null && t[0] !== t[1]) { updated = true; return notifyUpdate_(); }
      });
    }).then(function () { return res; });
  });
}

self.addEventListener("message", function (e) {
  if (!e.data || e.data.type !== "check-update" || !e.source) return;
  var key = e.source.url.split(/[?#]/)[0];
  if (updated) e.source.postMessage({ type: "app-updated" });
  e.waitUntil(caches.open(CACHE).then(function (cache) {
    return cache.match(key).then(function (old) { return refreshPage_(cache, key, old); });
  }).catch(function () {}));
});

self.addEventListener("fetch", function (e) {
  var req = e.request, url = new URL(req.url);
  if (req.method !== "GET") return;
  var font = url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com";
  if (url.origin !== location.origin && !font) return;   // طلبات Apps Script تروح للشبكة مباشرة

  var isPage = !font && (req.mode === "navigate" || /\/(index\.html)?$/.test(url.pathname));
  // ملفات التطبيق بتتحفظ من غير ?source=pwa وأخواتها، عشان يبقى فيه نسخة واحدة بس من كل ملف
  var key = font ? req : url.origin + url.pathname;

  e.respondWith(caches.open(CACHE).then(function (cache) {
    return cache.match(key).then(function (hit) {

      // الخطوط: من الكاش فورًا وتتحدث في الخلفية
      if (font) {
        var f = fetch(req).then(function (res) {
          if (res && (res.ok || res.type === "opaque")) cache.put(req, res.clone());
          return res;
        }).catch(function () { return hit; });
        return hit || f;
      }

      if (req.mode === "navigate") updated = false;

      // ملفات التطبيق: بتفتح فورًا من النسخة المحفوظة، والأحدث بتتحمّل في الخلفية.
      // النسخة دي (old) لازم تتعمل قبل ما نرجّع hit، لأن بعدها مينفعش تتقري تاني
      var net = isPage
        ? refreshPage_(cache, key, hit && hit.clone())
        : fetch(req.url, { cache: "no-cache" }).then(function (res) {
            if (res.ok && !res.redirected) cache.put(key, res.clone());
            return res;
          });
      if (!hit) return net.then(function (res) { return res.redirected ? fetch(req) : res; });
      e.waitUntil(net.catch(function () {}));
      return hit;
    });
  }));
});

// ---------- إشعارات الموبايل ----------
// السيرفر بيبعت نبضة فاضية، فهنا بنسأله "إيه الجديد؟" (بعنوان اشتراك الجهاز) ونعرض الإشعار
function fetchPending_() {
  return self.registration.pushManager.getSubscription().then(function (sub) {
    var url = self.APPS_SCRIPT_URL;
    if (!sub || !url) return [];
    return fetch(url, {
      method: "POST", redirect: "follow", credentials: "omit",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ fn: "pushFetch", args: [sub.endpoint] })
    }).then(function (r) { return r.json(); }).then(function (d) {
      return (d && d.ok && d.data && d.data.items) || [];
    });
  }).catch(function () { return []; });
}

self.addEventListener("push", function (e) {
  e.waitUntil(fetchPending_().then(function (items) {
    // لازم نعرض إشعار مع كل نبضة (شرط المتصفح). لو مفيش جديد بنعرض إشعار عام بيستبدل نفسه
    if (!items.length) items = [{ title: "أسرة الرسل", body: "فيه تحديث جديد في التطبيق", tag: "asret-generic" }];
    return Promise.all(items.map(function (it) {
      var opts = { body: it.body || "", icon: "icon-192.png", badge: "icon-192.png", dir: "rtl", lang: "ar", data: { url: it.url || "./" } };
      if (it.tag === "asret-generic" || it.tag === "asret-multi") { opts.tag = it.tag; opts.renotify = true; }
      return self.registration.showNotification(it.title || "أسرة الرسل", opts);
    }));
  }));
});

// الضغط على الإشعار: يفتح التطبيق (أو يرجّع الشاشة المفتوحة قدام)
self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  var target = new URL((e.notification.data && e.notification.data.url) || "./", self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (cs) {
    for (var i = 0; i < cs.length; i++) {
      if (cs[i].url.indexOf(self.registration.scope) === 0 && "focus" in cs[i]) {
        try { cs[i].postMessage({ type: "push-nav", url: target }); } catch (err) {}   // التطبيق مفتوح: نبعتله الصفحة اللي يروحلها
        return cs[i].focus();
      }
    }
    return self.clients.openWindow(target);
  }));
});
