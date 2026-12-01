using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

internal static class IndexStore
{
    private static readonly Dictionary<string, Database> Open = new Dictionary<string, Database>(StringComparer.OrdinalIgnoreCase);

    internal static int Run(Func<Func<Dictionary<string, object>, object>, int> requests)
    {
        try
        {
            try { Process.GetCurrentProcess().PriorityClass = ProcessPriorityClass.BelowNormal; } catch { }
            sqlite3_soft_heap_limit64(24 * 1024 * 1024);
            try { sqlite3_hard_heap_limit64(48 * 1024 * 1024); } catch (EntryPointNotFoundException) { }
            return requests(Execute);
        }
        finally { foreach (var database in Open.Values) database.Dispose(); }
    }

    private static object Execute(Dictionary<string, object> request)
    {
        string file = (string)request["file"];
        string command = (string)request["command"];
        Database db;
        if (command == "close")
        {
            if (Open.TryGetValue(file, out db)) { Open.Remove(file); db.Dispose(); }
            return null;
        }
        if (!Open.TryGetValue(file, out db)) { db = new Database(file); Open.Add(file, db); }
        if (command == "count") return db.Scalar("SELECT count(*) FROM files");
        if (command == "new-scan") return db.Transaction(delegate
        {
            db.Execute("UPDATE scan SET generation = generation + 1");
            return db.Scalar("SELECT generation FROM scan");
        });
        if (command == "query") return db.Query(request);

        long generation = Convert.ToInt64(request["generation"]);
        return db.Transaction<object>(delegate
        {
            if (generation != db.Scalar("SELECT generation FROM scan")) throw new InvalidOperationException("索引正在另一进程中更新");
            if (command == "write")
            {
                using (var stmt = db.Prepare("INSERT OR REPLACE INTO files(key,target,name,kind,generation) VALUES(?,?,?,?,?)"))
                {
                    foreach (IList row in (IList)request["rows"])
                    {
                        stmt.Bind(1, (string)row[0]);
                        stmt.Bind(2, (string)row[1]);
                        stmt.Bind(3, (string)row[2]);
                        stmt.Bind(4, Convert.ToInt64(row[3]));
                        stmt.Bind(5, generation);
                        stmt.Step();
                        stmt.Reset();
                    }
                }
                return null;
            }
            if (command == "remove")
            {
                string key = (string)request["key"];
                using (var stmt = db.Prepare("DELETE FROM files WHERE key = ? OR (key >= ? AND key < ?)"))
                {
                    stmt.Bind(1, key);
                    stmt.Bind(2, key + "\\");
                    stmt.Bind(3, key + "]");
                    stmt.Step();
                }
                return sqlite3_changes(db.Handle);
            }
            if (command == "finish")
            {
                using (var stmt = db.Prepare("DELETE FROM files WHERE generation <> ?")) { stmt.Bind(1, generation); stmt.Step(); }
                return db.Scalar("SELECT count(*) FROM files");
            }
            throw new ArgumentException("未知的索引操作");
        });
    }

    private sealed class Database : IDisposable
    {
        internal IntPtr Handle;
        internal Database(string file)
        {
            try
            {
                Check(sqlite3_open_v2(Utf8(file), out Handle, 0x00000002 | 0x00000004, IntPtr.Zero));
                Execute("PRAGMA busy_timeout=650");
                Execute("PRAGMA cache_size=-1536");
                Execute("PRAGMA mmap_size=0");
                Execute("PRAGMA temp_store=FILE");
                Execute("PRAGMA journal_mode=WAL");
                Execute("PRAGMA wal_autocheckpoint=128");
                Execute("PRAGMA synchronous=NORMAL");
                Execute("CREATE TABLE IF NOT EXISTS files (key TEXT PRIMARY KEY, target TEXT NOT NULL, name TEXT NOT NULL, kind INTEGER NOT NULL, generation INTEGER NOT NULL) WITHOUT ROWID");
                Execute("CREATE TABLE IF NOT EXISTS scan (id INTEGER PRIMARY KEY CHECK(id=1), generation INTEGER NOT NULL)");
                Execute("INSERT OR IGNORE INTO scan VALUES(1,0)");
            }
            catch { Dispose(); throw; }
        }

        internal void Check(int code)
        {
            if (code == 0 || code == 100 || code == 101) return;
            throw new InvalidOperationException("本地索引 SQLite (" + code + ") " + (Handle == IntPtr.Zero ? "无法打开数据库" : Marshal.PtrToStringUni(sqlite3_errmsg16(Handle))));
        }

        internal Statement Prepare(string sql) { return new Statement(this, sql); }
        internal void Execute(string sql) { using (var stmt = Prepare(sql)) { while (stmt.Step()) { } } }
        internal long Scalar(string sql) { using (var stmt = Prepare(sql)) { return stmt.Step() ? stmt.Number(0) : 0; } }

        internal T Transaction<T>(Func<T> action)
        {
            Execute("BEGIN IMMEDIATE");
            try { T result = action(); Execute("COMMIT"); return result; }
            catch { try { Execute("ROLLBACK"); } catch { } throw; }
        }

        internal object Query(Dictionary<string, object> request)
        {
            var terms = (IList)request["terms"];
            var parameters = new List<string>();
            var filters = new List<string>();
            var scores = new List<string>();
            string category = (string)request["category"];
            if (category == "folder") filters.Add("kind=1");
            if (category == "file") filters.Add("kind=0");
            var extension = (string)request["extension"];
            if (extension.Length > 0)
            {
                parameters.Add(extension);
                filters.Add("kind=0 AND substr(key,-length(?1))=?1");
            }
            foreach (string term in terms)
            {
                parameters.Add(term);
                string param = "?" + parameters.Count;
                filters.Add("instr(key," + param + ")>0");
                scores.Add("CASE WHEN name=" + param + " THEN 30 WHEN instr(name," + param + ")=1 THEN 20 WHEN instr(name," + param + ")>0 THEN 10 ELSE 2 END");
            }
            var where = filters.Count > 0 ? " WHERE " + String.Join(" AND ", filters.ToArray()) : "";
            var rank = scores.Count > 0 ? String.Join("+", scores.ToArray()) : "0";
            var order = scores.Count > 0 ? " ORDER BY score DESC,key" : " ORDER BY key";
            var result = new List<object>();
            var time = Stopwatch.StartNew();
            Progress limit = delegate { return time.ElapsedMilliseconds > 4500 ? 1 : 0; };
            sqlite3_progress_handler(Handle, 4096, limit, IntPtr.Zero);
            try
            {
                using (var stmt = Prepare("SELECT target,kind," + rank + " AS score FROM files" + where + order + " LIMIT 160"))
                {
                    for (var i = 0; i < parameters.Count; i++) stmt.Bind(i + 1, parameters[i]);
                    while (stmt.Step()) result.Add(new { target = stmt.Text(0), kind = stmt.Number(1) == 1 ? "folder" : "file", score = stmt.Number(2), source = "塘里本地索引" });
                }
            }
            finally { sqlite3_progress_handler(Handle, 0, null, IntPtr.Zero); GC.KeepAlive(limit); }
            return result;
        }

        public void Dispose() { if (Handle != IntPtr.Zero) { sqlite3_close(Handle); Handle = IntPtr.Zero; } }
    }

    private sealed class Statement : IDisposable
    {
        private readonly Database db;
        private IntPtr handle;
        internal Statement(Database database, string sql)
        {
            db = database;
            db.Check(sqlite3_prepare_v2(db.Handle, Utf8(sql), -1, out handle, IntPtr.Zero));
        }
        internal bool Step() { int code = sqlite3_step(handle); db.Check(code); return code == 100; }
        internal void Reset() { db.Check(sqlite3_reset(handle)); }
        internal void Bind(int index, string value) { var bytes = Utf8(value); db.Check(sqlite3_bind_text(handle, index, bytes, bytes.Length - 1, new IntPtr(-1))); }
        internal void Bind(int index, long value) { db.Check(sqlite3_bind_int64(handle, index, value)); }
        internal long Number(int index) { return sqlite3_column_int64(handle, index); }
        internal string Text(int index) { return Marshal.PtrToStringUni(sqlite3_column_text16(handle, index)) ?? ""; }
        public void Dispose() { if (handle != IntPtr.Zero) sqlite3_finalize(handle); }
    }

    private static byte[] Utf8(string value) { return Encoding.UTF8.GetBytes(value + "\0"); }
    private const string Sqlite = "winsqlite3.dll";
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int Progress(IntPtr context);
    [DllImport(Sqlite, CallingConvention = CallingConvention.Cdecl)] private static extern int sqlite3_open_v2(byte[] name, out IntPtr db, int flags, IntPtr vfs);
    [DllImport(Sqlite, CallingConvention = CallingConvention.Cdecl)] private static extern int sqlite3_close(IntPtr db);
    [DllImport(Sqlite, CallingConvention = CallingConvention.Cdecl)] private static extern IntPtr sqlite3_errmsg16(IntPtr db);
    [DllImport(Sqlite, CallingConvention = CallingConvention.Cdecl)] private static extern int sqlite3_prepare_v2(IntPtr db, byte[] sql, int count, out IntPtr stmt, IntPtr tail);
    [DllImport(Sqlite, CallingConvention = CallingConvention.Cdecl)] private static extern int sqlite3_step(IntPtr stmt);
    [DllImport(Sqlite, CallingConvention = CallingConvention.Cdecl)] private static extern int sqlite3_reset(IntPtr stmt);
    [DllImport(Sqlite, CallingConvention = CallingConvention.Cdecl)] private static extern int sqlite3_finalize(IntPtr stmt);
    [DllImport(Sqlite, CallingConvention = CallingConvention.Cdecl)] private static extern int sqlite3_bind_text(IntPtr stmt, int index, byte[] value, int count, IntPtr destructor);
    [DllImport(Sqlite, CallingConvention = CallingConvention.Cdecl)] private static extern int sqlite3_bind_int64(IntPtr stmt, int index, long value);
    [DllImport(Sqlite, CallingConvention = CallingConvention.Cdecl)] private static extern long sqlite3_column_int64(IntPtr stmt, int index);
    [DllImport(Sqlite, CallingConvention = CallingConvention.Cdecl)] private static extern IntPtr sqlite3_column_text16(IntPtr stmt, int index);
    [DllImport(Sqlite, CallingConvention = CallingConvention.Cdecl)] private static extern int sqlite3_changes(IntPtr db);
    [DllImport(Sqlite, CallingConvention = CallingConvention.Cdecl)] private static extern long sqlite3_soft_heap_limit64(long limit);
    [DllImport(Sqlite, CallingConvention = CallingConvention.Cdecl)] private static extern long sqlite3_hard_heap_limit64(long limit);
    [DllImport(Sqlite, CallingConvention = CallingConvention.Cdecl)] private static extern void sqlite3_progress_handler(IntPtr db, int opcodes, Progress callback, IntPtr context);
}
