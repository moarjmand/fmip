import type { ConsoleDecision } from '@fmip/contracts';

/**
 * The three data questions of 2026-12-13 (T-2137), as the publisher's
 * `deskDecisions` turns the desk files `E:/FMIP/ops/desk/decisions/
 * d-2026-12-13-0{2,3,4}.json` into the snapshot: real questions, for the
 * page's spec and its screenshots.
 */
export const DATA_DECISIONS: ConsoleDecision[] = [
  {
    id: 'd-2026-12-13-04',
    title: '۶۷ جفت بازیکن یا مربی تکراری مانده که بیرون از قاعدهٔ تفویض‌اند. کدام‌ها یکی شوند؟',
    status: 'open',
    summary:
      '۴۹ جفت در ۱۸ نوامبر با ابزار برگشت‌پذیر یکی شدند (۴۸ جفت قطعی برگهٔ حسابرس + Behnam Teymourian)؛ هیچ جفت قطعی دیگری نمانده و امروز چیزی یکی نشد. ۶۷ جفت باقی‌مانده: الف) ۳۰ جفت «بپرس» که نظر حسابرس «احتمالاً یکی‌اند» است؛ ب) ۷ جفت «بپرس» با نظر «نامشخص»؛ ج) ۸ جفت با باشگاه و ملیت مشترک که نامشان فقط در نشانه‌ها فرق دارد (Çetin/Cetin) و برگه خودش آن‌ها را بیرون از تفویض گذاشت؛ د) ۵ جفت هم‌نام با حذف نشانه‌ها بی‌باشگاه مشترک؛ هـ) ۱۷ جفت تازه که پس از برگه پیدا شده‌اند و نظر حسابرس ندارند. برای هر جفت در برگهٔ حسابرس (E:/FMIP/ops/reports/data-auditor/2026-11-17-duplicate-persons-review.csv) آمده: باشگاه‌ها، ملیت، شمار بازی در ترکیب، آخرین حضور، بازی‌هایی که یک شناسه در ترکیب و دیگری در آمار همان تیم آمده، و دلیل پرسش. فهرست یک‌خطی همهٔ ۶۷ جفت (هر دو نام، باشگاه‌ها، تاریخ تولد، هر دو شناسه، ماندگار پیشنهادی، نظر حسابرس): E:/FMIP/ops/reports/data-auditor/2026-12-13-dup-persons-ask.md. امروز برای همهٔ ۶۷ جفت دوباره شمرده شد: هیچ دو شناسه‌ای در ترکیب یک بازی با هم نیستند. هر یکی‌شدن با شمارهٔ ممیزی ثبت می‌شود و با --unmerge برمی‌گردد.',
    options: [
      {
        key: 'merge-likely',
        label: 'جفت‌های «احتمالاً یکی‌اند» یکی شوند، بقیه بمانند',
        detail:
          '۳۰ جفت گروه الف و ۸ جفت گروه ج (باشگاه و ملیت مشترک، فقط نشانه‌ها فرق دارد) یکی می‌شوند؛ ۷ جفت «نامشخص»، ۵ جفت گروه د و ۱۷ جفت تازه می‌مانند تا جدا پرسیده شوند. هر یکی‌شدن برگشت‌پذیر است.',
      },
      {
        key: 'one-by-one',
        label: 'هم‌تیمی هر جفت را جدا بگوید',
        detail:
          'در فایل فهرست کنار هر خط بنویسد: یکی / جدا / بعداً. «جدا»ها با --not-duplicate ثبت می‌شوند تا دیگر پرسیده نشوند.',
      },
      {
        key: 'leave',
        label: 'فعلاً همه بمانند',
        detail: 'صفحهٔ این افراد دوتا می‌ماند و آمارشان میان دو صفحه تقسیم است؛ چیزی خراب نمی‌شود.',
      },
    ],
    answer: null,
    decided_by: null,
    decided_at: null,
    category: 'data',
    subject: 'player',
    recommended: 'merge-likely',
    raised: '2026-12-13',
    from: 'engineering-session',
    evidence: [
      {
        label: 'فهرست یک‌خطی ۶۷ جفت',
        path: 'E:/FMIP/ops/reports/data-auditor/2026-12-13-dup-persons-ask.md',
      },
      {
        label: 'برگهٔ حسابرس (همهٔ جزئیات هر جفت)',
        path: 'E:/FMIP/ops/reports/data-auditor/2026-11-17-duplicate-persons-review.csv',
      },
      {
        label: 'گزارش فارسی بازبینی تکراری‌ها',
        path: 'E:/FMIP/ops/reports/data-auditor/2026-11-17-duplicate-persons-review-fa.md',
      },
    ],
    entities: [],
    note: null,
  },
  {
    id: 'd-2026-12-13-03',
    title: 'ترکیب‌های فصل ۲۰۲۵/۲۶ دو بازیکن به بازیکن اشتباه وصل است. تعمیر ثبت‌شده انجام شود؟',
    status: 'open',
    summary:
      'در تعمیر ۴ بازی (aud-2026-11-02-01، ۱۳ دسامبر) دیده شد: ۱۹ ردیف دیگر شمارهٔ ۶۸ الوحده (محمد علی حسین العبیدی) روی دروازه‌بان الوصل ثبت است؛ ۱۱ ردیف دیگر شمارهٔ ۳۹ پاناتینایکوس (جیانیس بوکوس) روی میخائیلیدیس (پائوک) است؛ و فهرست بازیکنان آروکا هنوز کیکو بوندوسو را شمارهٔ ۹۷ نشان می‌دهد (او بازیکن موریرنزه است). منبع داده خودش این شناسه‌ها را می‌فرستد؛ اگر ترکیب‌ها دوباره گرفته شوند ممکن است تعمیر برگردد.',
    options: [
      {
        key: 'repair',
        label: 'هر سه با سابقهٔ تغییر تعمیر شوند و از منبع رسمی هر بازی تأیید گرفته شود',
        detail: 'مثل ۴ بازی قبلی؛ هر ردیف با شمارهٔ ممیزی و مقدار قبلی.',
      },
      {
        key: 'report-provider',
        label: 'فقط به منبع داده گزارش شود و صبر کنیم',
        detail: 'تا منبع اصلاح نکند، صفحه‌ها خطا را نشان می‌دهند.',
      },
    ],
    answer: null,
    decided_by: null,
    decided_at: null,
    category: 'data',
    subject: 'player',
    recommended: 'repair',
    raised: '2026-12-13',
    from: 'engineering-session',
    evidence: [
      {
        label: 'یافتهٔ حسابرس aud-2026-11-02-01 (ترکیب‌های وصل‌شده به بازیکن اشتباه)',
        path: 'E:/FMIP/ops/findings/2026-11-02.jsonl',
      },
    ],
    entities: [
      {
        kind: 'player',
        id: 'c1ffe8b9-b55d-4c53-8d4a-bf8648c3933f',
        name: 'Giannis Michailidis',
      },
      {
        kind: 'player',
        id: '507df5a5-c511-494d-bff9-de3a0943453f',
        name: 'Kiko Bondoso',
      },
      {
        kind: 'team',
        id: 'b5f2b972-565b-4db0-9834-55d06adebbe3',
        name: 'Panathinaikos',
      },
      {
        kind: 'team',
        id: 'e06f6d33-4c41-4c97-aa3c-27c487c61388',
        name: 'PAOK',
      },
      {
        kind: 'team',
        id: '379b9a5c-b568-427f-8516-3c199d9c03aa',
        name: 'Arouca',
      },
      {
        kind: 'team',
        id: '88872be6-e36e-4f4d-9c8d-9b55f13e6092',
        name: 'Moreirense',
      },
    ],
    note: null,
  },
  {
    id: 'd-2026-12-13-02',
    title:
      'فینال کلاوسورا ۲۰۲۶ آرژانتین (روزاریو سنترال ۰ (۲) – ریورپلاته ۰ (۴)، ۱۲ دسامبر، زمین بی‌طرف لاپلاتا) روی سایت هنوز «برنامه‌ریزی‌شده، بی نتیجه» است. میزبان را چه ثبت کنیم؟',
    status: 'open',
    summary:
      'ما ریورپلاته را میزبان ثبت کرده‌ایم؛ لیگ حرفه‌ای و AFA روزاریو سنترال را میزبان اداری اعلام کرده‌اند (رتبهٔ بهتر گروه). منبع داده جای دو تیم را عوض کرده و چون مدل برای این بازی ۴ پیش‌بینی ثبت‌شده دارد (پیش‌بینی‌ها تغییرناپذیرند، قاعدهٔ ۵) سامانه به‌روزرسانی را متوقف کرده است. شناسهٔ ما 5480022a، منبع 1654478. منابع: ligaprofesional.ar و afa.com.ar.',
    options: [
      {
        key: 'lock-sides',
        label:
          'ریور میزبان بماند (زمین بی‌طرف بود) و سمت‌ها قفل شوند تا نتیجه و وضعیت به‌روز شوند؛ پیش‌بینی‌های مدل دست‌نخورده',
        detail: 'ابزار قفل سمت برای یک بازی ساخته می‌شود؛ هیچ پیش‌بینی بازنویسی نمی‌شود.',
      },
      {
        key: 'swap-exclude',
        label: 'روزاریو میزبان شود و ۴ پیش‌بینی مدل «غیرقابل ارزیابی» علامت بخورند',
        detail:
          'با منبع رسمی هم‌خوان است؛ ابزار جدید برای کنارگذاشتن پیش‌بینی از ارزیابی لازم است.',
      },
    ],
    answer: null,
    decided_by: null,
    decided_at: null,
    category: 'data',
    subject: 'match',
    recommended: 'lock-sides',
    raised: '2026-12-13',
    from: 'engineering-session',
    evidence: [
      {
        label: 'لیگ حرفه‌ای آرژانتین (Liga Profesional)',
        url: 'https://www.ligaprofesional.ar',
      },
      {
        label: 'فدراسیون فوتبال آرژانتین (AFA)',
        url: 'https://www.afa.com.ar',
      },
    ],
    entities: [
      {
        kind: 'match',
        id: '5480022a-f26d-4134-bf39-d265544b67b2',
        name: 'River Plate – Rosario Central (Clausura 2026 final)',
      },
      {
        kind: 'team',
        id: '7b2d246c-5c05-4f08-bac5-958ccf0477f8',
        name: 'River Plate',
      },
      {
        kind: 'team',
        id: 'b6775b97-3af6-462c-afa5-abcf49e24e88',
        name: 'Rosario Central',
      },
      {
        kind: 'competition',
        id: '2a364121-5ae9-4d4a-812f-c9643796c74b',
        name: 'Liga Profesional Argentina',
      },
    ],
    note: null,
  },
];
