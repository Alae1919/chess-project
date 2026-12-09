-- V10: the flat (2D) board becomes the default, for new accounts and existing ones.
-- Players can still switch back to 3D in the board picker.
ALTER TABLE user_preferences ALTER COLUMN board_mode SET DEFAULT '2d';
UPDATE user_preferences SET board_mode = '2d' WHERE board_mode = '3d';
