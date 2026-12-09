-- V10: new accounts start on the flat (2D) board. Existing rows keep the mode they have.
ALTER TABLE user_preferences ALTER COLUMN board_mode SET DEFAULT '2d';
