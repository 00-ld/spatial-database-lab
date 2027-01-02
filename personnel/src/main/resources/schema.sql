-- Use an empty course database. No personal records or default accounts.
CREATE TABLE IF NOT EXISTS `user` (
 id BIGINT PRIMARY KEY AUTO_INCREMENT,
 username VARCHAR(64) NOT NULL UNIQUE,
 password VARCHAR(180) NOT NULL,
 role VARCHAR(16) NOT NULL DEFAULT 'user',
 create_time DATETIME DEFAULT CURRENT_TIMESTAMP,
 updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 CHECK (role IN ('admin','user'))
) CHARACTER SET utf8mb4;

CREATE TABLE IF NOT EXISTS employee (
 id BIGINT PRIMARY KEY AUTO_INCREMENT,
 name VARCHAR(50) NOT NULL,
 age INT NOT NULL,
 gender INT NOT NULL,
 phone VARCHAR(50) NOT NULL,
 department VARCHAR(50) NOT NULL,
 employee_no INT NOT NULL UNIQUE,
 status VARCHAR(16) NOT NULL,
 job_desc TEXT NOT NULL,
 create_time DATETIME DEFAULT CURRENT_TIMESTAMP,
 updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 CHECK (age BETWEEN 18 AND 60 AND gender IN (1,2) AND employee_no > 0),
 CHECK (status IN ('在岗','休假','离职'))
) CHARACTER SET utf8mb4;

CREATE TABLE IF NOT EXISTS inspection_order (
 id CHAR(36) PRIMARY KEY,
 title VARCHAR(60) NOT NULL,
 roads JSON NOT NULL,
 created_by VARCHAR(64) NOT NULL,
 created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 INDEX ix_order_created (created_at, id)
) CHARACTER SET utf8mb4;

CREATE TABLE IF NOT EXISTS inspection_stop (
 order_id CHAR(36) NOT NULL,
 seq SMALLINT UNSIGNED NOT NULL,
 device VARCHAR(80) NOT NULL,
 vehicle CHAR(2) NOT NULL,
 road TINYINT UNSIGNED NOT NULL,
 x DOUBLE NOT NULL,
 y DOUBLE NOT NULL,
 state VARCHAR(12) NOT NULL DEFAULT 'pending',
 finding VARCHAR(240),
 checked_by VARCHAR(64),
 checked_at DATETIME,
 resolution VARCHAR(240),
 resolved_by VARCHAR(64),
 resolved_at DATETIME,
 PRIMARY KEY (order_id, seq),
 UNIQUE (order_id, device),
 FOREIGN KEY (order_id) REFERENCES inspection_order(id),
 CHECK (state IN ('pending','issue','done','resolved')),
 CHECK (road BETWEEN 1 AND 46 AND vehicle IN ('01','02','03','04'))
) CHARACTER SET utf8mb4;
