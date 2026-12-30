# Supabase setup (phone + PC sync + shared library roles)

1. Create a project at https://supabase.com
2. Copy **Project URL** and **anon public** key from **Project Settings → API**
3. Copy `.env.example` to `.env` and paste those values
4. In Supabase **SQL Editor**, run `supabase/schema.sql`
5. Then run `supabase/migrations/001_workspace_roles.sql` (shared library + viewer/editor/admin)
6. Run `supabase/migrations/002_note_type_parent.sql` (one-level subtypes)
7. Run `supabase/migrations/003_note_ask_items.sql` (admin AI ask Q&A on notes)
8. Run `supabase/migrations/004_note_links.sql` (related notes)
9. Run `supabase/migrations/005_signup_domain_allowlist.sql` (signup limited to `@onitio.com`)
10. Run `supabase/migrations/006_note_created_by.sql` (editors may only edit/delete notes & images they created; admins can edit anyone’s)
11. Run `supabase/migrations/007_note_edit_locks.sql` (soft edit locks so two people don’t overwrite the same open note)
12. Run `supabase/migrations/008_realtime_library_tables.sql` (Realtime publication for live wall sync)
13. Run `supabase/migrations/009_team_reactions.sql` (team-visible reaction counts; cart stays personal)
14. Run `supabase/migrations/010_library_member_labels.sql` (author labels on wall cards)
15. Run `supabase/migrations/011_admin_taxonomy_mutate.sql` (only admins may rename/delete shared labels, types, stock; editors may still create)
16. Run `supabase/migrations/017_temp_allow_hotmail_signup.sql` (temporary: also allow `@hotmail.com` signups)
17. **Authentication → Sign In / Providers → Email**:
   turn **off** “Confirm email” so signup signs you in immediately.
   Hosted Supabase projects turn confirmation **on** by default. With confirmation on, every signup sends mail through Supabase’s built-in mailer, which allows **2 emails per hour** for the whole project and only delivers to the Supabase organization’s team addresses. New `@onitio.com` or `@hotmail.com` users then fail with `email rate limit exceeded` or `Email address not authorized`.
   Keep confirmation on only after custom SMTP (or the Send Email hook) is configured.
18. Restart `npm run dev`, open the app, **Sign up once** with your email  
   - First account becomes **admin** of the shared library  
   - Later accounts join as **viewers** (browse only) until an admin promotes them to **editor** or **admin**  
   - **Editors** can create notes and change only their own notes/images; **admins** can change any  
   - **Editors** may create labels / types / stock; only **admins** may delete or rename that shared taxonomy  
   - New signups must use an **`@onitio.com`** or **`@hotmail.com`** address (temporary Hotmail allow; existing admin `anton.liampa@outlook.com` remains allowed)

### Optional: AI Ask (admin only)

1. Deploy the edge function: `supabase functions deploy note-ask`
2. Set the secret: `supabase secrets set OPENAI_API_KEY=sk-...`
3. Admins see an **Ask** section on notes: 1–3 questions, answered with type + question only (no title/description sent to the model)

Without `.env`, the app still works in **local-only** IndexedDB mode (no login, no phone sync).

Existing local notes are **not** migrated automatically yet — cloud starts empty for your account (unless you already created notes as the first/admin user).

### Signup fails with “email rate limit exceeded”

1. In Supabase, open **Authentication → Sign In / Providers → Email** and turn **off** “Confirm email”.
2. Open **Authentication → Users**. Confirm or delete any leftover unconfirmed accounts from earlier signup attempts.
3. Ask the new user to create the account again. New members join as viewers until an admin grants edit access.

If you need confirmation emails in production, configure custom SMTP first, then raise the Auth email rate limit.
