CREATE TABLE IF NOT EXISTS users (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(30) NOT NULL,
  username_key VARCHAR(30) NOT NULL UNIQUE,
  password_hash VARCHAR(100) NOT NULL,
  created_at TIMESTAMP(3) NOT NULL
);

CREATE TABLE IF NOT EXISTS user_profile_avatars (
  user_id BIGINT NOT NULL PRIMARY KEY,
  version CHAR(36) NOT NULL,
  image_data MEDIUMBLOB NOT NULL,
  CONSTRAINT fk_profile_avatar_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash VARCHAR(64) PRIMARY KEY,
  user_id BIGINT NOT NULL,
  expires_at TIMESTAMP(3) NOT NULL,
  CONSTRAINT fk_auth_session_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS oauth_login_states (
  state_hash VARCHAR(64) PRIMARY KEY,
  provider VARCHAR(16) NOT NULL,
  code_verifier VARCHAR(128) NOT NULL,
  expires_at TIMESTAMP(3) NOT NULL
);



CREATE TABLE IF NOT EXISTS oauth_identities (
  provider VARCHAR(16) NOT NULL,
  app_id VARBINARY(255) NOT NULL,
  provider_user_id VARBINARY(255) NOT NULL,
  user_id BIGINT NOT NULL,
  created_at TIMESTAMP(3) NOT NULL,
  PRIMARY KEY (provider, app_id, provider_user_id),
  CONSTRAINT fk_oauth_identity_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS footprint_libraries (
  user_id BIGINT PRIMARY KEY,
  CONSTRAINT fk_footprint_library_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS footprints (
  id VARCHAR(128) PRIMARY KEY,
  user_id BIGINT NOT NULL,
  province VARCHAR(40) NOT NULL,
  city VARCHAR(120) NOT NULL,
  photo_date DATE,
  note TEXT NOT NULL,
  themes VARCHAR(200) NOT NULL,
  image_path VARCHAR(255),
  image_data MEDIUMBLOB,
  image_type VARCHAR(30),
  created_at TIMESTAMP(3) NOT NULL,
  updated_at TIMESTAMP(3) NOT NULL,
  CONSTRAINT fk_footprint_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_footprint_owner (user_id, created_at)
);

CREATE TABLE IF NOT EXISTS footprint_imports (
  user_id BIGINT NOT NULL,
  source_id VARCHAR(128) NOT NULL,
  PRIMARY KEY (user_id, source_id),
  CONSTRAINT fk_footprint_import_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS footprint_upload_sessions (
  id CHAR(36) PRIMARY KEY,
  user_id BIGINT NOT NULL,
  total_size INT NOT NULL,
  image_type VARCHAR(30) NOT NULL,
  sha256 CHAR(64) NOT NULL,
  expires_at TIMESTAMP(3) NOT NULL,
  completed BOOLEAN NOT NULL DEFAULT FALSE,
  INDEX idx_footprint_upload_expiry (expires_at),
  INDEX idx_footprint_upload_owner (user_id, completed, expires_at),
  CONSTRAINT fk_footprint_upload_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS footprint_upload_frames (
  upload_id CHAR(36) NOT NULL,
  frame_index INT NOT NULL,
  sha256 CHAR(64) NOT NULL,
  payload MEDIUMBLOB NOT NULL,
  PRIMARY KEY (upload_id, frame_index),
  CONSTRAINT fk_footprint_upload_frame FOREIGN KEY (upload_id) REFERENCES footprint_upload_sessions(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS travel_media (
  id CHAR(36) PRIMARY KEY,
  user_id BIGINT NOT NULL,
  media_type VARCHAR(30) NOT NULL,
  payload MEDIUMBLOB NOT NULL,
  expires_at TIMESTAMP(3),
  CONSTRAINT fk_travel_media_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_travel_media_expiry (expires_at)
);

CREATE TABLE IF NOT EXISTS travel_guides (
  user_id BIGINT NOT NULL,
  id VARCHAR(128) NOT NULL,
  content LONGTEXT NOT NULL,
  published BOOLEAN NOT NULL,
  updated_at TIMESTAMP(3) NOT NULL,
  PRIMARY KEY (user_id, id),
  CONSTRAINT fk_travel_guide_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS planner_workspaces (
  user_id BIGINT NOT NULL PRIMARY KEY,
  content LONGTEXT NOT NULL,
  phase VARCHAR(8),
  task_id CHAR(36),
  claim_token CHAR(36),
  claim_until TIMESTAMP(3),
  updated_at TIMESTAMP(3) NOT NULL,
  INDEX idx_planner_pending (phase, claim_until, updated_at),
  CONSTRAINT fk_planner_workspace_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS community_posts (
  seq BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  id CHAR(36) NOT NULL UNIQUE,
  user_id BIGINT NOT NULL,
  content LONGTEXT NOT NULL,
  search_text LONGTEXT NOT NULL,
  updated_at TIMESTAMP(3) NOT NULL,
  published_at TIMESTAMP(3),
  CONSTRAINT fk_community_post_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_community_post_feed (published_at, seq),
  INDEX idx_community_post_owner (user_id, updated_at)
);

CREATE TABLE IF NOT EXISTS community_comments (
  seq BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  id CHAR(36) NOT NULL UNIQUE,
  post_id CHAR(36) NOT NULL,
  user_id BIGINT NOT NULL,
  reply_to CHAR(36),
  body VARCHAR(2000) NOT NULL,
  created_at TIMESTAMP(3) NOT NULL,
  CONSTRAINT fk_community_comment_post FOREIGN KEY (post_id) REFERENCES community_posts(id) ON DELETE CASCADE,
  CONSTRAINT fk_community_comment_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_community_comment_thread (post_id, seq)
);

CREATE TABLE IF NOT EXISTS community_likes (
  user_id BIGINT NOT NULL,
  post_id CHAR(36) NOT NULL,
  PRIMARY KEY (user_id, post_id),
  INDEX idx_community_like_post (post_id),
  CONSTRAINT fk_community_like_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_community_like_post FOREIGN KEY (post_id) REFERENCES community_posts(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS community_follows (
  user_id BIGINT NOT NULL,
  followed_id BIGINT NOT NULL,
  PRIMARY KEY (user_id, followed_id),
  CONSTRAINT fk_community_follow_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_community_follow_author FOREIGN KEY (followed_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS community_direct_messages (
  seq BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  sender_id BIGINT NOT NULL,
  recipient_id BIGINT NOT NULL,
  client_id CHAR(36) NOT NULL,
  body TEXT NOT NULL,
  sent_at TIMESTAMP(3) NOT NULL,
  UNIQUE KEY uq_direct_message_retry (sender_id, client_id),
  INDEX idx_direct_message_thread (sender_id, recipient_id, seq),
  INDEX idx_direct_message_recipient (recipient_id, seq),
  CONSTRAINT fk_direct_message_sender FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_direct_message_recipient FOREIGN KEY (recipient_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS community_editorial_authors (
  id VARCHAR(160) NOT NULL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  avatar VARCHAR(255)
);

CREATE TABLE IF NOT EXISTS community_editorial_author_accounts (
  author_id VARCHAR(160) NOT NULL PRIMARY KEY,
  user_id BIGINT NOT NULL UNIQUE,
  CONSTRAINT fk_editorial_account_author FOREIGN KEY (author_id) REFERENCES community_editorial_authors(id),
  CONSTRAINT fk_editorial_account_user FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS community_editorial_posts (
  id VARCHAR(36) NOT NULL PRIMARY KEY,
  author_id VARCHAR(160) NOT NULL,
  feed_order INT NOT NULL,
  title VARCHAR(255) NOT NULL,
  body LONGTEXT NOT NULL,
  city VARCHAR(120) NOT NULL,
  province VARCHAR(120) NOT NULL,
  subject VARCHAR(255) NOT NULL,
  photos LONGTEXT NOT NULL,
  search_text LONGTEXT NOT NULL,
  INDEX idx_editorial_feed (feed_order, id),
  CONSTRAINT fk_editorial_post_author FOREIGN KEY (author_id) REFERENCES community_editorial_authors(id)
);

CREATE TABLE IF NOT EXISTS community_editorial_likes (
  user_id BIGINT NOT NULL,
  post_id VARCHAR(36) NOT NULL,
  PRIMARY KEY (user_id, post_id),
  INDEX idx_editorial_like_post (post_id),
  CONSTRAINT fk_editorial_like_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_editorial_like_post FOREIGN KEY (post_id) REFERENCES community_editorial_posts(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS community_editorial_comments (
  id CHAR(36) NOT NULL PRIMARY KEY,
  seq BIGINT NOT NULL AUTO_INCREMENT UNIQUE,
  post_id VARCHAR(36) NOT NULL,
  user_id BIGINT NOT NULL,
  body TEXT NOT NULL,
  created_at TIMESTAMP(6) NOT NULL,
  private_legacy BOOLEAN NOT NULL DEFAULT FALSE,
  INDEX idx_editorial_comment_thread (post_id, seq),
  CONSTRAINT fk_editorial_comment_post FOREIGN KEY (post_id) REFERENCES community_editorial_posts(id) ON DELETE CASCADE,
  CONSTRAINT fk_editorial_comment_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS community_editorial_follows (
  user_id BIGINT NOT NULL,
  author_id VARCHAR(160) NOT NULL,
  PRIMARY KEY (user_id, author_id),
  CONSTRAINT fk_editorial_follow_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_editorial_follow_author FOREIGN KEY (author_id) REFERENCES community_editorial_authors(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS community_editorial_messages (
  user_id BIGINT NOT NULL,
  author_id VARCHAR(160) NOT NULL,
  id VARCHAR(36) NOT NULL,
  body TEXT NOT NULL,
  sent_at TIMESTAMP(6) NOT NULL,
  PRIMARY KEY (user_id, author_id, id),
  INDEX idx_editorial_message_thread (user_id, author_id, sent_at, id),
  CONSTRAINT fk_editorial_message_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_editorial_message_author FOREIGN KEY (author_id) REFERENCES community_editorial_authors(id) ON DELETE CASCADE
);
