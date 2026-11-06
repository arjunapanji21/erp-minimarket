COPY tbl_kantor (kodekantor, namakantor) FROM stdin;
UTM	Utama
SMR	Cabang
\.
COPY tbl_itemjenis (jenis, ketjenis) FROM stdin;
MIN	Minuman
\.
COPY tbl_itemmerek (merek, ketmerek) FROM stdin;
TEH	Teh Cap
\.
COPY tbl_item (kodeitem, namaitem, jenis, satuan, hargapokok, hargajual1, merek, statushapus, stok, stokmin) FROM stdin;
SKU1	Teh Botol	MIN	PCS	1000	1500	TEH	f	0	2
SKU2	Air	MIN	PCS	0	500	TEH	f	99	0
\.
COPY tbl_itemsatuanjml (kodeitem, satuan, jumlahkonv, kodebarcode) FROM stdin;
SKU1	PCS	1	899111
SKU1	DUS	12	899111D
\.
COPY tbl_itemhj (kodeitem, level, hargajual) FROM stdin;
SKU1	2	1800
\.
COPY tbl_itemstok (kodeitem, kantor, stok, hppdasar) FROM stdin;
SKU1	UTM	4	1000
SKU1	SMR	6	1100
SKU2	UTM	3	0
\.
COPY tbl_supel (kode, tipe, nama, telepon, email, kota, alamat, npwp, kontak) FROM stdin;
SU1	SU	Sumber Teh	08120001	teh@example.test	Jakarta	Jl. Gudang	01.000	Andi
PL1	PL	Pelanggan Contoh	08130001	pl@example.test	Jakarta	Jl. Mawar		
\.
COPY tbl_user (kode, password) FROM stdin;
admin	s3cret-user
\.
COPY tbl_ikhd (notransaksi, tanggal, kodesupel, totalakhir, potfaktur, pajak, jmltunai, user1) FROM stdin;
IK1	2024-06-01	PL1	1500	0	0	1500	Kasir Contoh
\.
COPY tbl_ikdt (notransaksi, kodeitem, jumlah, satuan, harga, total, hppdasar) FROM stdin;
IK1	SKU1	1	PCS	1500	1500	1000
\.
COPY tbl_imhd (notransaksi, tanggal, kodesupel, totalakhir, potfaktur, pajak, jmltunai, user1) FROM stdin;
IM1	2024-03-01	SU1	4000	0	0	0	
\.
COPY tbl_imdt (notransaksi, kodeitem, jumlah, satuan, harga, total, hppdasar) FROM stdin;
IM1	SKU1	4	DUS	1000	4000	1000
\.
