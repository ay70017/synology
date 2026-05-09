import express from 'express';
import session from 'express-session';
import multer from 'multer';
import fetch from 'node-fetch';
import FormData from 'form-data';
import { ApolloServer, gql } from 'apollo-server-express';
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

const app = express();
const upload = multer({ storage: multer.memoryStorage() });

const NAS_URL = process.env.NAS_URL || 'http://YOUR_NAS_IP:5000';
const SESSION_SECRET = process.env.SESSION_SECRET || 'change_this_secret';
const PORT = process.env.PORT || 3000;

// ---------------------------------------------------------------------------
// Session (httpOnly cookie — จำ login 30 วัน)
// ---------------------------------------------------------------------------
app.use(session({
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    maxAge: 30 * 24 * 60 * 60 * 1000, // 30 วัน
    secure: process.env.NODE_ENV === 'production',
  },
}));

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ---------------------------------------------------------------------------
// Synology REST helper
// ---------------------------------------------------------------------------
async function callSyno(endpoint, params, sid) {
  const url = `${NAS_URL}${endpoint}?${params.toString()}`;
  const headers = {};
  if (sid) headers['Cookie'] = `id=${sid}`;

  const res = await fetch(url, { method: 'GET', headers });
  const json = await res.json();

  if (!json.success) {
    throw new Error(`Synology error code: ${json.error?.code ?? 'unknown'}`);
  }
  return json.data;
}

// ---------------------------------------------------------------------------
// GraphQL Schema
// ---------------------------------------------------------------------------
const typeDefs = gql`
  type SharedFolder {
    name: String
    path: String
    isdir: Boolean
  }

  type FileTime {
    mtime: Int
    crtime: Int
  }

  type FileItem {
    name: String
    path: String
    isdir: Boolean
    size: String
    time: FileTime
  }

  type AuthResult {
    success: Boolean!
    message: String
  }

  type UploadResult {
    success: Boolean!
    message: String
  }

  type Query {
    me: String
    listSharedFolders: [SharedFolder]
    listFiles(folderPath: String!): [FileItem]
  }

  type Mutation {
    login(account: String!, password: String!): AuthResult
    logout: Boolean
  }
`;

// ---------------------------------------------------------------------------
// Resolvers
// ---------------------------------------------------------------------------
const resolvers = {
  Query: {
    me: (_, __, { session }) => session.account || null,

    listSharedFolders: async (_, __, { session }) => {
      if (!session.sid) throw new Error('Not authenticated');
      const params = new URLSearchParams({
        api: 'SYNO.FileStation.List', version: '2', method: 'list_share',
      });
      const data = await callSyno('/webapi/entry.cgi', params, session.sid);
      return data.shares;
    },

    listFiles: async (_, { folderPath }, { session }) => {
      if (!session.sid) throw new Error('Not authenticated');
      const params = new URLSearchParams({
        api: 'SYNO.FileStation.List', version: '2', method: 'list',
        folder_path: folderPath,
        additional: '["size","time"]',
      });
      const data = await callSyno('/webapi/entry.cgi', params, session.sid);
      return data.files;
    },
  },

  Mutation: {
    login: async (_, { account, password }, { session }) => {
      const params = new URLSearchParams({
        api: 'SYNO.API.Auth', version: '3', method: 'login',
        account, passwd: password, format: 'sid',
      });
      const data = await callSyno('/webapi/auth.cgi', params);
      session.sid = data.sid;
      session.account = account;
      return { success: true, message: 'Login สำเร็จ' };
    },

    logout: async (_, __, { session }) => {
      if (session.sid) {
        try {
          const params = new URLSearchParams({
            api: 'SYNO.API.Auth', version: '1', method: 'logout',
          });
          await callSyno('/webapi/auth.cgi', params, session.sid);
        } catch (_) {}
      }
      session.destroy(() => {});
      return true;
    },
  },
};

// ---------------------------------------------------------------------------
// REST endpoint สำหรับ Upload (multer จัดการ multipart)
// ---------------------------------------------------------------------------
app.post('/upload', upload.single('file'), async (req, res) => {
  if (!req.session?.sid) {
    return res.status(401).json({ success: false, message: 'Not authenticated' });
  }
  if (!req.file) {
    return res.status(400).json({ success: false, message: 'ไม่มีไฟล์' });
  }

  const destPath = req.body.dest_folder_path || '/homes/admin';

  try {
    const form = new FormData();
    form.append('api', 'SYNO.FileStation.Upload');
    form.append('version', '2');
    form.append('method', 'upload');
    form.append('path', destPath);
    form.append('create_parents', 'true');
    form.append('overwrite', 'true');
    form.append('file', req.file.buffer, {
      filename: req.file.originalname,
      contentType: req.file.mimetype,
    });

    const uploadRes = await fetch(`${NAS_URL}/webapi/entry.cgi`, {
      method: 'POST',
      headers: {
        ...form.getHeaders(),
        Cookie: `id=${req.session.sid}`,
      },
      body: form,
    });

    const json = await uploadRes.json();
    if (json.success) {
      res.json({ success: true, message: `อัปโหลด "${req.file.originalname}" สำเร็จ` });
    } else {
      res.json({ success: false, message: `Error code: ${json.error?.code}` });
    }
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ---------------------------------------------------------------------------
// Apollo Server
// ---------------------------------------------------------------------------
const server = new ApolloServer({
  typeDefs,
  resolvers,
  context: ({ req }) => ({ session: req.session }),
});

await server.start();
server.applyMiddleware({ app, path: '/graphql' });

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
  console.log(`GraphQL at http://localhost:${PORT}/graphql`);
});
