-- Make the first user (you) an admin
-- Replace 'your-email@example.com' with your actual email address

UPDATE user_profiles
SET role = 'admin'
WHERE email = 'team@astrader.co.in';  -- ← Change this to your email

-- Verify the update
SELECT id, email, role FROM user_profiles WHERE role = 'admin';
