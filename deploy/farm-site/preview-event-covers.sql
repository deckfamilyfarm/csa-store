-- Install in the production store schema only after approving this preview grant.
-- The preview login can see only images referenced by published events.
CREATE SQL SECURITY DEFINER VIEW `store`.`farm_published_event_images` AS
SELECT image.id, image.bytes
FROM `store`.`farm_event_images` AS image
WHERE EXISTS (
  SELECT 1
  FROM `store`.`farm_events` AS event
  WHERE event.published->>'$.coverId' = image.id
);

GRANT SELECT ON `store`.`farm_published_event_images` TO 'dff_preview_events_reader'@'%';
