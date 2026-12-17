-- Catalog photos (10 Dec 2026), taken from the company catalog PDFs:
-- Italian Heritage trays, Gourmet antipasti and the 6 oz flow-pack chubs (the chubs used to show a sliced tray),
-- Fresh Slice collections and master tray, 'nduja food-service tray, and the same-product variants
-- (guanciale chubs, RW strips, chorizo iberico strips). "?v=2" makes phones load the corrected chub photos.
-- Safe to run more than once.
update public.products p set image_path = v.path
from (values
  ('CBD005','/products/CBD005.webp'),
  ('PRD004','/products/PRD004.webp'),
  ('SA0064','/products/SA0064.webp'),
  ('SAS034','/products/SAS034.webp'),
  ('SAS035','/products/SAS035.webp'),
  ('SAS036','/products/SAS036.webp'),
  ('SAS037','/products/SAS037.webp'),
  ('SAS038','/products/SAS038.webp'),
  ('SAS039','/products/SAS039.webp'),
  ('SAS053','/products/SAS053.webp'),
  ('SAS054','/products/SAS054.webp'),
  ('SL0018','/products/SL0018.webp'),
  ('SL0035','/products/SL0035.webp'),
  ('SLD010','/products/SLD010.webp'),
  ('SLD011','/products/SLD011.webp'),
  ('SLS017','/products/SLS017.webp'),
  ('SLS019','/products/SLS019.webp'),
  ('SLS020','/products/SLS020.webp'),
  ('SLS021','/products/SLS021.webp'),
  ('SNS031','/products/SNS031.webp'),
  ('SNS033','/products/SNS033.webp'),
  ('SNS034','/products/SNS034.webp'),
  ('SNS035','/products/SNS035.webp'),
  ('SNS036','/products/SNS036.webp'),
  ('SNS037','/products/SNS037.webp'),
  ('SA0049','/products/SA0049.webp?v=2'),
  ('SA0050','/products/SA0050.webp?v=2'),
  ('SA0051','/products/SA0051.webp?v=2')
) as v(sku, path)
where p.sku = v.sku;

select count(*) filter (where image_path is not null) as with_photo, count(*) as products from public.products where active;
