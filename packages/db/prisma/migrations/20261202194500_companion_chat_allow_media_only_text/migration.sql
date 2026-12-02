-- Allow empty message text when a companion chat message carries image or voice attachments (ADR-67).
-- Application-level Zod contract (`companionSendSchema`) still enforces non-empty text OR >= 1 attachment.
ALTER TABLE "trip_companion_message"
  DROP CONSTRAINT IF EXISTS "trip_companion_message_text_check";
