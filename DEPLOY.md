# نشر الأنيس بنسختين

الواجهة تتصل الآن بـ Supabase مباشرةً. تعليمات Cloudflare أدناه هي مسار
نشر الواجهة الحالي؛ تعليمات Render/Railway وNetlify المتبقية تخصّ تشغيل
Express القديم للتوافق، ولم تُحذف إعداداته.

المشروع كان يُنشر مرّتين من نفس الشيفرة، والفارق كلّه في متغيّرات البيئة:

| | نسخة المسجد (Production) | نسخة العرض (Demo) |
|---|---|---|
| الغرض | الاستعمال الحقيقي | المعرض والـ HR |
| ملف القاعدة | `DB_FILE=data/anis.db` | `DB_FILE=data/demo.db` |
| البيانات | حقيقية، لا تُمسّ | `npm run db:seed-demo` |
| `JWT_SECRET` | مفتاح خاص | مفتاح **مختلف** |

ملفّا القاعدة منفصلان، فتشغيل بذرة العرض لا يمسّ بيانات المسجد إطلاقاً.

---

## محلياً

```bash
npm install && npm run api:install
cp .env.example .env
cp server/.env.example server/.env

# نسخة العرض: بيانات جاهزة ممتلئة
DB_FILE=data/demo.db npm run db:seed-demo
npm run dev:all                        # الخادم والواجهة معاً
```

أو في نافذتين منفصلتين: `npm run api` ثم `npm run dev`. إن نسيت نافذة
الخادم فسيردّ وسيط Vite بـ **503** ورسالة تقول أيّ أمر ينقص — وليس 500
غامضاً كما كان.

حسابات نسخة العرض — كلمة المرور للجميع `123456`:

| الدور | اسم الدخول | ما يراه |
|---|---|---|
| مدير | `demo_admin` | كل شيء + إدارة حسابات الكادر |
| مشرف | `demo_supervisor` | كل الحلقات والتقارير، بلا إدارة حسابات |
| أستاذ | `demo_teacher` | حلقتاه فقط (الفرقان والنور) |

البذرة تولّد ٣ حلقات و١٥ طالباً و٦٠ يوماً من الحضور والتسميع والنقاط
بتواريخ ماضية حقيقية، فتظهر لوحة الصدارة والتقارير ممتلئة. التوليد حتميّ:
كل تشغيل يعطي نفس الأرقام، فلقطات المعرض تبقى مطابقة.

---

## نشر الواجهة على Cloudflare Workers

اضبط متغيّري البناء العامّين:

```text
VITE_SUPABASE_URL
VITE_SUPABASE_ANON_KEY
```

أمر البناء `npm run build`، ومجلد النشر `dist`. يضبط `wrangler.jsonc`
مجلد الأصول ويستخدم `not_found_handling: "single-page-application"` حتى تعمل
المسارات الداخلية عند فتحها مباشرة. انشر باستخدام `npx wrangler deploy`.
طبّق ترحيلات `supabase/migrations` بالترتيب، وارفع Edge Functions
`cloudinary-sign` و`admin-users` و`login-linked`. تحتاج الأولى أسرار Cloudinary، وتستخدم
الأخيرتان `SUPABASE_SERVICE_ROLE_KEY` من أسرار Edge Functions فقط. لا تضفه إلى
متغيرات الواجهة أو ملفاتها.
حسابات الدخول تستخدم Supabase Auth بهوية داخلية مشتقة من اسم المستخدم:
`user-<SHA-256 للاسم المطبّع>@auth.anis.invalid`. تنشئ وظيفة `admin-users`
حساب Auth وتربطه تلقائياً بـ `users.auth_user_id` عند إضافة الكادر؛ هذا
النطاق غير قابل لاستقبال رسائل، لذا لا تستخدم تأكيد البريد لهذه الحسابات.

لدعم حساب قديم مرتبط ببريد مختلف، نفّذ `005_linked_login.sql` في SQL Editor
ثم انشر `npx supabase functions deploy login-linked` في مشروع Supabase نفسه
قبل نشر الواجهة. بعد رفض العنوان المشتق قد يظهر طلب 400 يليه نجاح
`login-linked`. تبحث الوظيفة بالاسم ثم اسم المستخدم وتتحقق من كلمة المرور عبر
Supabase Auth. لا تنشئ رابطاً مفقوداً ولا تفاضل بين حسابين متساويين في المطابقة.
للفحص فقط شغّل `supabase/diagnostics/check-login.sql` في SQL Editor.

تبقى تعليمات نشر Express أدناه للتوافق مع النشر الحالي؛ لم تُحذف إعدادات
الخادم أو Netlify في هذه الخطوة.

## على Render أو Railway

كل نسخة = خدمتان: خادم (Web Service) وواجهة (Static Site).

### ١. الخادم

| | |
|---|---|
| Root Directory | `server` |
| Build | `npm ci && npm run build` |
| Start | `npm run start` |

المتغيّرات (انظر `server/.env.example` للتفاصيل):

```
NODE_ENV=production
DB_FILE=data/demo.db                 # أو data/anis.db للمسجد
UPLOADS_DIR=data/uploads
JWT_SECRET=<ولّد مفتاحاً — ومختلفاً لكل نسخة>
CORS_ORIGINS=https://<نطاق-الواجهة>
```

`PORT` تحقنه المنصّة تلقائياً، فلا تضبطه.

> **القرص:** القاعدة SQLite ملفّ على القرص، وأقراص المنصّات مؤقتة —
> يُمسح المحتوى مع كل إعادة نشر. اربط **Persistent Disk** (Render) أو
> **Volume** (Railway) بمجلّد `server/data`. لنسخة العرض هذا مقبول حتى
> بلا قرص: يكفي إعادة تشغيل البذرة. لنسخة المسجد القرص إلزاميّ.

بعد أول نشر لنسخة العرض، شغّل مرّة واحدة من طرفية المنصّة:

```bash
npm run db:seed-demo
```

### ٢. الواجهة

| | |
|---|---|
| Root Directory | جذر المستودع |
| Build | `npm ci && npm run build` |
| Publish | `dist` |

```
VITE_API_BASE_URL=https://<نطاق-الخادم>
```

بلا شرطة مائلة في النهاية وبلا `/api` — العميل يضيفه. متغيّرات `VITE_`
تُدمج في الملفات وقت البناء وتصبح مقروءة للجميع، فلا تضع فيها أسراراً،
وأعد البناء بعد أي تغيير فيها.

---

## تحقّق بعد النشر

1. `https://<نطاق-الخادم>/api/health` يعيد `{"status":"ok"}`.
2. الدخول بحساب `demo_admin` / `123456` على نسخة العرض.
3. لوحة التحكم تُظهر أرقام اليوم، والتقارير تُظهر صدارة غير فارغة.

خطأ CORS في الطرفية معناه أن `CORS_ORIGINS` على الخادم لا يطابق نطاق
الواجهة تماماً (البروتوكول والنطاق، بلا شرطة في النهاية).

---

## Railway بخدمة واحدة (الأبسط)

الخادم نفسه يقدّم الواجهة المبنيّة: `/api/*` للـ API، وكل ما دونه
`index.html` ليتولّاه React Router. هذا يلغي خطأ **405 Method Not Allowed**
على `POST /api/auth/login` الناتج عن استضافة الواجهة كموقع ثابت يبتلع
مسارات الـ API.

| | |
|---|---|
| Root Directory | جذر المستودع |
| Build | `npm ci && npm run build:all` |
| Start | `npm start` |

المتغيّرات:

```
NODE_ENV=production
DB_FILE=data/demo.db                 # أو data/anis.db للمسجد
UPLOADS_DIR=data/uploads
JWT_SECRET=<ولّد مفتاحاً>
SEED_DEMO_ON_START=true              # نسخة العرض فقط
```

`PORT` تحقنه المنصّة. لا تضبط `VITE_API_BASE_URL` ولا `CORS_ORIGINS`:
الواجهة والـ API على نفس الأصل، فالطلبات تذهب إلى `/api` نسبياً.

`SEED_DEMO_ON_START=true` يزرع بيانات العرض عند الإقلاع **فقط إن كانت
القاعدة فارغة**، فلا تُمسح البيانات مع كل إعادة تشغيل. قرص Railway مؤقّت
ما لم تربط Volume بـ `server/data`؛ مع البذرة التلقائية تقلع نسخة العرض
ممتلئة بعد كل نشر بلا تدخّل. لإعادة البناء عمداً: `SEED_DEMO_FORCE=true`.
