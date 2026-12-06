'use strict';
/**
 * Gera um banco de DEMONSTRAÇÃO (data/demo.db por padrão) para conhecer o sistema e para os testes.
 * NÃO é usado pelo banco real (data/escola.db). Uso: npm run seed:demo   →   npm run start:demo
 */
const fs = require('node:fs');
const path = require('node:path');
const dbm = require('./db');
const D = require('./dates');
const auth = require('./auth');

function seed(dbPath, { year = 2026, until = D.today(), seedNum = 42 } = {}) {
  if (dbPath !== ':memory:' && fs.existsSync(dbPath)) {
    for (const ext of ['', '-wal', '-shm']) if (fs.existsSync(dbPath + ext)) fs.unlinkSync(dbPath + ext);
  }
  const db = dbm.open(dbPath);
  let s = seedNum;
  const rnd = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };

  const first = ['Ana', 'João', 'Maria', 'Pedro', 'Lucas', 'Julia', 'Gabriel', 'Beatriz', 'Rafael', 'Larissa', 'Mateus', 'Camila', 'Gustavo', 'Fernanda', 'Felipe', 'Amanda', 'Bruno', 'Letícia', 'Thiago', 'Mariana', 'Vinícius', 'Isabela', 'Leonardo', 'Sofia', 'Daniel', 'Laura', 'Rodrigo', 'Helena', 'Diego', 'Valentina', 'Caio', 'Yasmin', 'Eduardo', 'Lívia', 'Henrique', 'Clara', 'Arthur', 'Alice', 'Miguel', 'Manuela'];
  const last = ['Silva', 'Santos', 'Oliveira', 'Souza', 'Rodrigues', 'Ferreira', 'Alves', 'Pereira', 'Lima', 'Gomes', 'Costa', 'Ribeiro', 'Martins', 'Carvalho', 'Almeida', 'Lopes', 'Soares', 'Fernandes', 'Vieira', 'Barbosa', 'Rocha', 'Dias', 'Nascimento', 'Andrade', 'Moreira', 'Nunes', 'Marques', 'Machado', 'Mendes', 'Freitas'];

  dbm.tx(db, () => {
    dbm.run(db, 'INSERT INTO users(username, name, password_hash, role) VALUES (?,?,?,?)', 'admin', 'Administrador (demo)', auth.hashPassword('demo1234'), 'admin');
    dbm.run(db, 'INSERT INTO users(username, name, password_hash, role) VALUES (?,?,?,?)', 'secretaria', 'Secretaria (demo)', auth.hashPassword('demo1234'), 'secretaria');
    dbm.run(db, "INSERT OR REPLACE INTO meta(key, value) VALUES ('escola_nome', 'Escola Demonstração')");
    dbm.run(db, 'INSERT INTO school_years(year, start_date, end_date) VALUES (?,?,?)', year, `${year}-02-02`, `${year}-12-04`);
    const events = [
      [`${year}-01-01`, `${year}-01-31`, 'ferias', 'Férias escolares'],
      [`${year}-02-16`, `${year}-02-18`, 'feriado', 'Carnaval'],
      [`${year}-04-03`, `${year}-04-03`, 'feriado', 'Sexta-feira Santa'],
      [`${year}-04-21`, `${year}-04-21`, 'feriado', 'Tiradentes'],
      [`${year}-05-01`, `${year}-05-01`, 'feriado', 'Dia do Trabalho'],
      [`${year}-06-04`, `${year}-06-05`, 'recesso', 'Corpus Christi e recesso'],
      [`${year}-07-13`, `${year}-07-31`, 'ferias', 'Férias de julho'],
      [`${year}-09-07`, `${year}-09-07`, 'feriado', 'Independência do Brasil'],
      [`${year}-10-12`, `${year}-10-12`, 'feriado', 'Nossa Senhora Aparecida'],
      [`${year}-10-15`, `${year}-10-15`, 'sem_aula', 'Dia do Professor'],
      [`${year}-11-02`, `${year}-11-02`, 'feriado', 'Finados'],
      [`${year}-11-20`, `${year}-11-20`, 'feriado', 'Consciência Negra'],
      [`${year}-12-05`, `${year}-12-31`, 'ferias', 'Férias de fim de ano'],
    ];
    for (const e of events) dbm.run(db, 'INSERT INTO calendar_events(start_date, end_date, type, description) VALUES (?,?,?,?)', ...e);

    const classes = [['6º A', '6º ano', 'Manhã'], ['6º B', '6º ano', 'Tarde'], ['7º A', '7º ano', 'Manhã'], ['7º B', '7º ano', 'Tarde'], ['8º A', '8º ano', 'Manhã'], ['8º B', '8º ano', 'Tarde'], ['9º A', '9º ano', 'Manhã']];
    const studentRisk = [];
    const used = new Set();
    let mat = 1000;
    for (const [name, grade, shift] of classes) {
      const cid = Number(dbm.run(db, 'INSERT INTO classes(name, grade, shift, year) VALUES (?,?,?,?)', name, grade, shift, year).lastInsertRowid);
      const classRisk = name === '8º B' ? 0.08 : name === '7º B' ? 0.05 : 0.03;
      const n = 22 + Math.floor(rnd() * 8);
      for (let i = 0; i < n; i++) {
        let nm;
        do { nm = `${first[Math.floor(rnd() * first.length)]} ${last[Math.floor(rnd() * last.length)]} ${last[Math.floor(rnd() * last.length)]}`; } while (used.has(nm));
        used.add(nm);
        const sid = Number(dbm.run(db, 'INSERT INTO students(name, enrollment, class_id, status) VALUES (?,?,?,?)', nm, String(++mat), cid, 'ativo').lastInsertRowid);
        const chronic = rnd() < 0.08;
        studentRisk.push({ sid, cid, p: chronic ? 0.2 + rnd() * 0.15 : classRisk * (0.3 + rnd() * 1.4), monday: rnd() < 0.05 });
      }
    }

    const off = new Set();
    for (const e of events) for (const d of D.eachDay(e[0], e[1])) off.add(d);
    const insS = db.prepare('INSERT INTO attendance_sessions(class_id, date, created_by, updated_by) VALUES (?,?,1,1)');
    const insR = db.prepare('INSERT INTO attendance_records(session_id, student_id, status) VALUES (?,?,?)');
    const byClass = new Map();
    for (const st of studentRisk) { if (!byClass.has(st.cid)) byClass.set(st.cid, []); byClass.get(st.cid).push(st); }
    const end = until < `${year}-12-04` ? until : `${year}-12-04`;
    for (const d of D.eachDay(`${year}-02-02`, end)) {
      const wd = D.weekday(d);
      if (wd === 0 || wd === 6 || off.has(d)) continue;
      const month = Number(d.slice(5, 7));
      const seasonal = month >= 9 ? 1.35 : month === 6 ? 1.2 : 1; // faltas aumentam no 2º semestre
      for (const [cid, list] of byClass) {
        const sid = Number(insS.run(cid, d).lastInsertRowid);
        for (const st of list) {
          let p = st.p * seasonal * (st.monday && wd === 1 ? 6 : 1);
          if (wd === 5) p *= 1.2;
          const r = rnd();
          const status = r < p ? (rnd() < 0.22 ? 'J' : 'A') : 'P';
          insR.run(sid, st.sid, status);
        }
      }
    }
    // Um aluno transferido e um inativo, para demonstrar as regras de histórico.
    const t = byClass.get(1)[0];
    dbm.run(db, "UPDATE students SET class_id = 2 WHERE id = ?", t.sid);
    dbm.run(db, 'INSERT INTO student_transfers(student_id, from_class_id, to_class_id, date, user_id) VALUES (?,?,?,?,1)', t.sid, 1, 2, `${year}-08-03`);
    dbm.run(db, "UPDATE students SET status = 'inativo' WHERE id = ?", byClass.get(3)[1].sid);
  });
  return db;
}

if (require.main === module) {
  const target = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'demo.db');
  const db = seed(target);
  const n = dbm.get(db, 'SELECT (SELECT COUNT(*) FROM students) AS alunos, (SELECT COUNT(*) FROM attendance_sessions) AS chamadas').valueOf();
  db.close();
  console.log(`Banco de demonstração criado em ${target} (${n.alunos} alunos, ${n.chamadas} chamadas).`);
  console.log('Inicie com: npm run start:demo   — login: admin / demo1234');
}

module.exports = { seed };
