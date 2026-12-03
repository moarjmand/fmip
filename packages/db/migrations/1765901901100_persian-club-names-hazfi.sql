-- Up Migration
-- Persian names for the 50 Iranian clubs of the Hazfi Cup that had none
-- (T-2014, des-2026-12-03-01; written by the agent at the maintainer's
-- request, D-175), read from production on 2026-12-03 (read-only): 13 of
-- this season's cup and 37 of the 2020/21 to 2024/25 cups, five of them
-- also Pro League clubs. Each spelling is the club's own as the league's
-- draws and the Persian press print it (sources in the T-2014 pull request);
-- the provider's English name is only how the row was found. Found by the
-- provider's team id in `provider_mapping`, never by a name (rule 1); clubs
-- only; a deployment without these clubs writes nothing, and a club that
-- already has a Persian name keeps it.
WITH names(external_id, fa) AS (
  VALUES
    -- This season's cup (13)
    ('10398', 'برق شیراز'), ('20802', 'بعثت کرمانشاه'), ('10387', 'چوکا تالش'),
    ('7500', 'داماش گیلان'), ('25365', 'فولاد هرمزگان'), ('22886', 'کیا تهران'),
    ('2718', 'مس کرمان'), ('10399', 'نفت و گاز گچساران'), ('7502', 'نیروی زمینی تهران'),
    ('27221', 'پادیاب خلخال'), ('2736', 'سایپا'), ('18302', 'شهرداری نوشهر'),
    ('22890', 'شناورسازی قشم'),
    -- Earlier cups (37)
    ('20801', 'آریو اسلامشهر'), ('7499', 'آرمان گهر سیرجان'), ('16466', 'آوالان کامیاران'),
    ('16467', 'داماش پارسه تهران'), ('19965', 'دریا کاسپین بابل'), ('15540', 'استقلال ملاثانی'),
    ('25364', 'فرد البرز'), ('20803', 'ایمان سبز شیراز'), ('18300', 'خلیج فارس ماهشهر'),
    ('7501', 'خوشه طلایی'), ('2720', 'ماشین‌سازی تبریز'), ('10382', 'مس نوین کرمان'),
    ('22236', 'مس سونگون ورزقان'), ('24800', 'پالایش نفت بندرعباس'), ('2707', 'نفت مسجدسلیمان'),
    ('2726', 'نود ارومیه'), ('22887', 'نیکا پارس چالوس'), ('2740', 'پدیده مشهد'),
    ('2702', 'پارس جنوبی جم'), ('10383', 'پاس همدان'), ('2727', 'قشقایی شیراز'),
    ('7503', 'رایکا بابل'), ('22888', 'سپنتا تربت حیدریه'), ('22889', 'ستارگان بهمن جوان تهران'),
    ('18301', 'شهید اورکی اسلامشهر'), ('16468', 'شاهین بندرعامری'), ('2729', 'شاهین شهرداری بوشهر'),
    ('25366', 'شاهین تهران'), ('15542', 'شهرداری آستارا'), ('25367', 'شهرداری بندرعباس'),
    ('16469', 'شهرداری بردسکن'), ('18014', 'شهرداری همدان'), ('2723', 'شهرداری ماهشهر'),
    ('22237', 'شهر راز شیراز'), ('19966', 'ون پارس نقش جهان'), ('16470', 'ویستا توربین تهران'),
    ('25368', 'تهران یاسا')
)
INSERT INTO entity_alias (entity_type, entity_id, alias, language, kind, source)
SELECT 'team', m.internal_id, n.fa, 'fa', 'name', 't2014'
  FROM names n
  JOIN provider_mapping m
    ON m.provider = 'api_football' AND m.entity_type = 'team' AND m.external_id = n.external_id
  JOIN team t ON t.id = m.internal_id AND t.kind = 'club'
 WHERE NOT EXISTS (
   SELECT 1 FROM entity_alias a
    WHERE a.entity_type = 'team' AND a.entity_id = m.internal_id
      AND a.language = 'fa' AND a.kind = 'name'
 )
ON CONFLICT DO NOTHING;

-- Down Migration
DELETE FROM entity_alias WHERE entity_type = 'team' AND language = 'fa' AND kind = 'name' AND source = 't2014';
