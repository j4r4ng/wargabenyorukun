const express = require('express');
const session = require('express-session');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const bcrypt = require('bcryptjs');

const app = express();
const PORT = process.env.PORT || 3000;
const DB_PATH = path.join(__dirname, 'data', 'database.json');

// --- MIDDLEWARE & KONFIGURASI ---
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.set('view engine', 'ejs');
app.use(session({
    secret: 'kampung-secret-key',
    resave: false,
    saveUninitialized: true
}));

// Konfigurasi Penyimpanan File (Multer)
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, 'public/uploads/');
    },
    filename: (req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, 'avatar-' + uniqueSuffix + path.extname(file.originalname));
    }
});
const upload = multer({ 
    storage: storage,
    limits: { fileSize: 2 * 1024 * 1024 } // Batas maksimal file 2MB
});

// --- HELPER DATABASE (JSON) ---
function readDB() {
    return JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
}
function writeDB(data) {
    fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2));
}

// Global Authentication Middleware
function checkAuth(req, res, next) {
    if (!req.session.user) return res.redirect('/login');
    res.locals.user = req.session.user;
    next();
}

// --- JALUR AKSES (ROUTES) ---

// 1. LOGIN & LOGOUT
app.get('/login', (req, res) => {
    const msg = req.session.msg || null;
    req.session.msg = null;
    res.render('login', { msg: msg });
});

app.post('/login', (req, res) => {
    const { username, password } = req.body;
    const db = readDB();
    const user = db.users.find(u => u.username === username.toLowerCase().trim());
    
    if (user && bcrypt.compareSync(password, user.password)) {
        req.session.user = user;
        return res.redirect('/');
    }
    res.render('login', { msg: { type: 'error', text: 'Username atau Password salah!' } });
});

app.get('/logout', (req, res) => {
    req.session.destroy();
    res.redirect('/login');
});

// 2. DASHBOARD UTAMA
app.get('/', checkAuth, (req, res) => {
    const db = readDB();
    
    // Hitung Demografi per RT
    const demografi = {};
    db.warga.forEach(w => {
        demografi[w.rt] = (demografi[w.rt] || 0) + 1;
    });

    // Hitung Total Kas (Hanya yang berstatus Berhasil)
    const totalKas = db.iuran
        .filter(i => i.status === 'Berhasil')
        .reduce((sum, curr) => sum + (curr.nominal || 5000), 0);

    res.render('dashboard', { demografi, totalKas, page: 'dashboard', user: req.session.user });
});

// 3. KELOLA DATA WARGA
app.get('/warga', checkAuth, (req, res) => {
    const db = readDB();
    res.render('warga', { 
        user: req.session.user, 
        warga: db.warga || [], 
        page: 'warga' 
    });
});

app.post('/warga/add', checkAuth, (req, res) => {
    if (req.session.user.role !== 'admin') return res.status(403).send('Forbidden');
    const db = readDB();
    
    const wargaBaru = {
        id: db.warga.length > 0 ? db.warga[db.warga.length - 1].id + 1 : 1,
        nama: req.body.nama,
        rt: req.body.rt,
        umur: parseInt(req.body.umur),
        hp: req.body.hp
    };
    
    db.warga.push(wargaBaru);
    writeDB(db);
    res.redirect('/warga');
});

app.post('/warga/edit/:id', checkAuth, (req, res) => {
    if (req.session.user.role !== 'admin') return res.status(403).send('Forbidden');
    const db = readDB();
    const id = parseInt(req.params.id);
    const idx = db.warga.findIndex(w => w.id === id);
    
    if (idx !== -1) {
        db.warga[idx] = {
            id: id,
            nama: req.body.nama,
            rt: req.body.rt,
            umur: parseInt(req.body.umur),
            hp: req.body.hp
        };
        writeDB(db);
    }
    res.redirect('/warga');
});

// 4. MANAGEMENT IURAN BULANAN
app.get('/iuran', checkAuth, (req, res) => {
    const db = readDB();
    const iuranLengkap = db.iuran.map(i => {
        const warga = db.warga.find(w => w.id === i.wargaId);
        return { ...i, namaWarga: warga ? warga.nama : 'Diputus/Keluar' };
    });
    res.render('iuran', { iuran: iuranLengkap, warga: db.warga, page: 'iuran', user: req.session.user });
});

app.post('/iuran/bayar', checkAuth, upload.single('bukti'), (req, res) => {
    const db = readDB();
    const newIuran = {
        id: Date.now(),
        wargaId: parseInt(req.body.wargaId),
        bulan: req.body.bulan,
        metode: req.body.metode,
        bukti: req.file ? `/uploads/${req.file.filename}` : '',
        status: req.session.user.role === 'admin' ? 'Berhasil' : 'Pending',
        nominal: 5000
    };
    db.iuran.push(newIuran);
    writeDB(db);
    res.redirect('/iuran');
});

app.post('/iuran/aksi/:id/:status', checkAuth, (req, res) => {
    if (req.session.user.role !== 'admin') return res.status(403).send('Forbidden');
    const db = readDB();
    const iuran = db.iuran.find(i => i.id === parseInt(req.params.id));
    if (iuran) {
        iuran.status = req.params.status;
        writeDB(db);
    }
    res.redirect('/iuran');
});

// 5. DATA ASET KAMPUNG
app.get('/aset', checkAuth, (req, res) => {
    const db = readDB();
    res.render('aset', { aset: db.aset, page: 'aset', user: req.session.user });
});

app.post('/aset/add', checkAuth, (req, res) => {
    if (req.session.user.role !== 'admin') return res.status(403).send('Forbidden');
    const db = readDB();
    const total = parseInt(req.body.total);
    db.aset.push({
        id: Date.now(),
        nama: req.body.nama,
        total: total,
        tersedia: total,
        lokasi: req.body.lokasi,
        sewaWarga: parseInt(req.body.sewaWarga),
        sewaLuar: parseInt(req.body.sewaLuar),
        hpGudang: req.body.hpGudang
    });
    writeDB(db);
    res.redirect('/aset');
});

app.post('/aset/edit/:id', checkAuth, (req, res) => {
    if (req.session.user.role !== 'admin') return res.status(403).send('Forbidden');
    const db = readDB();
    const id = parseInt(req.params.id);
    const idx = db.aset.findIndex(a => a.id === id);
    
    if (idx !== -1) {
        db.aset[idx] = {
            id: id,
            nama: req.body.nama,
            total: parseInt(req.body.total),
            tersedia: parseInt(req.body.tersedia),
            lokasi: req.body.lokasi,
            sewaWarga: parseInt(req.body.sewaWarga),
            sewaLuar: parseInt(req.body.sewaLuar),
            hpGudang: req.body.hpGudang
        };
        writeDB(db);
    }
    res.redirect('/aset');
});

// 6. PEMINJAMAN ASET
app.get('/peminjaman', checkAuth, (req, res) => {
    const db = readDB();
    res.render('peminjaman', { peminjaman: db.peminjaman, aset: db.aset, page: 'peminjaman', user: req.session.user });
});

app.post('/peminjaman/add', checkAuth, (req, res) => {
    const db = readDB();
    const asetId = parseInt(req.body.asetId);
    const jumlah = parseInt(req.body.jumlah);
    const itemAset = db.aset.find(a => a.id === asetId);

    if (!itemAset || itemAset.tersedia < jumlah) {
        return res.send("<script>alert('Stok aset tidak mencukupi!'); window.location='/peminjaman';</script>");
    }

    const tarif = req.body.domisili === 'warga' ? itemAset.sewaWarga : itemAset.sewaLuar;
    const totalBiaya = tarif * jumlah;
    itemAset.tersedia -= jumlah;

    db.peminjaman.push({
        id: Date.now(),
        barang: itemAset.nama,
        asetId: asetId,
        namaPeminjam: req.body.namaPeminjam,
        domisili: req.body.domisili,
        jumlah: jumlah,
        alamat: req.body.alamat,
        hp: req.body.hp,
        tglPinjam: req.body.tglPinjam,
        tglBalik: req.body.tglBalik,
        totalBiaya: totalBiaya,
        status: 'Dipinjam'
    });

    writeDB(db);
    res.redirect('/peminjaman');
});

app.post('/peminjaman/kembali/:id', checkAuth, (req, res) => {
    const db = readDB();
    const pinjam = db.peminjaman.find(p => p.id === parseInt(req.params.id));
    if (pinjam && pinjam.status === 'Dipinjam') {
        const itemAset = db.aset.find(a => a.id === pinjam.asetId);
        if (itemAset) itemAset.tersedia += pinjam.jumlah;
        pinjam.status = 'Kembali';
        writeDB(db);
    }
    res.redirect('/peminjaman');
});

// 7. DIGITAL BUKU TAMU
app.get('/bukutamu', checkAuth, (req, res) => {
    const db = readDB();
    res.render('bukutamu', { 
        user: req.session.user, 
        bukutamu: db.bukutamu || [],
        page: 'bukutamu'
    });
});

app.post('/bukutamu/add', checkAuth, (req, res) => {
    const db = readDB();
    const sekarang = new Date();
    const opsiWaktu = { 
        timeZone: 'Asia/Jakarta', 
        day: '2-digit', 
        month: '2-digit', 
        year: 'numeric', 
        hour: '2-digit', 
        minute: '2-digit',
        hour12: false 
    };
    const formatTanggal = sekarang.toLocaleString('id-ID', opsiWaktu).replace(/\//g, '-');

    const tamuBaru = {
        id: db.bukutamu.length > 0 ? db.bukutamu[db.bukutamu.length - 1].id + 1 : 1,
        tanggal: formatTanggal + ' WIB',
        nama: req.body.nama,
        instansi: req.body.instansi,
        hp: req.body.hp,
        keperluan: req.body.keperluan
    };

    db.bukutamu.push(tamuBaru);
    writeDB(db);
    res.redirect('/bukutamu');
});

app.post('/bukutamu/delete/:id', checkAuth, (req, res) => {
    if (req.session.user.role !== 'admin') return res.status(403).send('Forbidden');
    const db = readDB();
    const id = parseInt(req.params.id);
    db.bukutamu = db.bukutamu.filter(t => t.id !== id);
    writeDB(db);
    res.redirect('/bukutamu');
});

// 8. SETTING AKUN MANDIRI (PROFIL, FOTO, & PASSWORD)
app.get('/setting', checkAuth, (req, res) => {
    const msg = req.session.msg || null;
    req.session.msg = null;
    res.render('setting', { 
        user: req.session.user, 
        msg: msg,
        page: 'setting'
    });
});

app.post('/setting/profile', checkAuth, upload.single('foto'), (req, res) => {
    const db = readDB();
    const userId = req.session.user.id;
    const idx = db.users.findIndex(u => u.id === userId);

    if (idx !== -1) {
        db.users[idx].nama = req.body.nama;
        if (req.file) {
            db.users[idx].foto = '/uploads/' + req.file.filename;
        }
        writeDB(db);
        req.session.user = db.users[idx];
        req.session.msg = { type: 'success', text: 'Profil berhasil diperbarui!' };
    } else {
        req.session.msg = { type: 'error', text: 'Gagal memperbarui profil.' };
    }
    res.redirect('/setting');
});

app.post('/setting/password', checkAuth, (req, res) => {
    const { password_baru, konfirmasi_password } = req.body;

    if (password_baru !== konfirmasi_password) {
        req.session.msg = { type: 'error', text: 'Konfirmasi password tidak cocok!' };
        return res.redirect('/setting');
    }

    const db = readDB();
    const userId = req.session.user.id;
    const idx = db.users.findIndex(u => u.id === userId);

    if (idx !== -1) {
        const salt = bcrypt.genSaltSync(10);
        db.users[idx].password = bcrypt.hashSync(password_baru, salt);
        writeDB(db);
        req.session.msg = { type: 'success', text: 'Password berhasil diubah!' };
    } else {
        req.session.msg = { type: 'error', text: 'Gagal mengubah password.' };
    }
    res.redirect('/setting');
});

// 9. REGISTRASI / BUAT AKUN WARGA BARU
app.get('/register', (req, res) => {
    const msg = req.session.msg || null;
    req.session.msg = null; 
    res.render('register', { msg: msg });
});

app.post('/register', (req, res) => {
    const { username, nama, password, konfirmasi_password } = req.body;
    const db = readDB();

    if (password !== konfirmasi_password) {
        req.session.msg = { type: 'error', text: 'Konfirmasi password tidak cocok!' };
        return res.redirect('/register');
    }

    const namaUserKecil = username.toLowerCase().trim();
    const userEksis = db.users.find(u => u.username === namaUserKecil);
    if (userEksis) {
        req.session.msg = { type: 'error', text: 'Username sudah terdaftar! Gunakan nama lain.' };
        return res.redirect('/register');
    }

    const salt = bcrypt.genSaltSync(10);
    const userBaru = {
        id: db.users.length > 0 ? db.users[db.users.length - 1].id + 1 : 1,
        username: namaUserKecil,
        password: bcrypt.hashSync(password, salt),
        nama: nama,
        role: 'warga',
        foto: '/uploads/default.png'
    };

    db.users.push(userBaru);
    writeDB(db);

    req.session.msg = { type: 'success', text: 'Akun berhasil dibuat! Silakan gunakan untuk login.' };
    res.redirect('/login');
});

// 10. PANEL PENGELOLAAN AKUN (KHUSUS ADMIN)
app.get('/akun', checkAuth, (req, res) => {
    if (req.session.user.role !== 'admin') {
        return res.status(403).send('Akses Ditolak: Halaman ini hanya untuk Administrator.');
    }
    const db = readDB();
    const msg = req.session.msg || null;
    req.session.msg = null;

    res.render('akun', {
        user: req.session.user,
        users: db.users || [],
        msg: msg,
        page: 'akun'
    });
});

app.post('/akun/edit-password/:id', checkAuth, (req, res) => {
    if (req.session.user.role !== 'admin') return res.status(403).send('Forbidden');
    const db = readDB();
    const targetId = parseInt(req.params.id);
    const { password_baru } = req.body;
    
    const idx = db.users.findIndex(u => u.id === targetId);
    if (idx !== -1) {
        const salt = bcrypt.genSaltSync(10);
        db.users[idx].password = bcrypt.hashSync(password_baru, salt);
        writeDB(db);
        req.session.msg = { type: 'success', text: `Password untuk akun "${db.users[idx].nama}" berhasil diperbarui!` };
    } else {
        req.session.msg = { type: 'error', text: 'Gagal mereset password, akun tidak ditemukan.' };
    }
    res.redirect('/akun');
});

app.post('/akun/delete/:id', checkAuth, (req, res) => {
    if (req.session.user.role !== 'admin') return res.status(403).send('Forbidden');
    const db = readDB();
    const targetId = parseInt(req.params.id);

    if (targetId === req.session.user.id) {
        req.session.msg = { type: 'error', text: 'Tindakan Ilegal: Anda tidak diperbolehkan menghapus akun Anda sendiri!' };
        return res.redirect('/akun');
    }

    const userLama = db.users.find(u => u.id === targetId);
    if (userLama) {
        db.users = db.users.filter(u => u.id !== targetId);
        writeDB(db);
        req.session.msg = { type: 'success', text: `Akun "${userLama.nama}" berhasil dihapus.` };
    } else {
        req.session.msg = { type: 'error', text: 'Akun gagal dihapus atau sudah tidak ada.' };
    }
    res.redirect('/akun');
});

// --- INISIALISASI & JALANKAN SERVER ---
if (!fs.existsSync(path.join(__dirname, 'public', 'uploads'))){
    fs.mkdirSync(path.join(__dirname, 'public', 'uploads'), { recursive: true });
}

app.listen(PORT, '0.0.0.0', () => console.log(`Server Kampung aktif di http://localhost:${PORT}`));
