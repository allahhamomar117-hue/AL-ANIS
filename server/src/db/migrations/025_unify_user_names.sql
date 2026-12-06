UPDATE users
SET name = CASE
      WHEN username IS NOT NULL AND TRIM(username) <> '' THEN TRIM(username)
      ELSE name
    END,
    username = CASE
      WHEN username IS NOT NULL AND TRIM(username) <> '' THEN TRIM(username)
      ELSE name
    END;