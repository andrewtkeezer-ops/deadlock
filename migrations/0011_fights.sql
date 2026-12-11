-- Fights: a per-game summary of who you hit and who hit you, built from deadlock-api's damage matrix
-- (bulk metadata include_player_damage_matrix, added upstream 2026-12-03). NULL = not fetched yet; {"none":1} = no data.
ALTER TABLE player_matches ADD COLUMN fight TEXT;
