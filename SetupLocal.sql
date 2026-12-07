-- Register this laptop as a room reader after applying Schema.sql.
-- Run again safely if the reader has already been registered.
INSERT INTO attendance.rfid_readers (reader_code, location)
VALUES ('CTE-LAPTOP', 'CTE Attendance Kiosk')
ON CONFLICT (reader_code) DO NOTHING;
