const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  downloadContentFromMessage,
  delay
} = require("@whiskeysockets/baileys");
const pino = require("pino");
const fs = require("fs");
const path = require("path");
const config = require("./config");
const { execFile } = require("child_process");
const yts = require("yt-search");
const axios = require("axios");
const GIFTED_DLS = require("gifted-dls");
const gifted = new GIFTED_DLS();
const { Sticker, StickerTypes } = require("wa-sticker-formatter");
const os = require("os");
const SESSION_DIR = path.join(__dirname, "session");
const START_TIME = Date.now();
let runtimePrefix = config.PREFIX || ".";
let botMode = (config.WORKTYPE || config.MODE || "public").toLowerCase();
let pairingRequested = false;

const linkRegex =
  /(https?:\/\/|www\.|chat\.whatsapp\.com\/|wa\.me\/|t\.me\/|discord\.gg\/)/i;

let antiLinkEnabled = String(config.ANTILINK).toLowerCase() === "true";

function formatUptime(ms) {
  const sec = Math.floor(ms / 1000);
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${d}d ${h}h ${m}m ${s}s`;
}

function normalizeNumber(val = "") {
  return String(val).replace(/[^0-9]/g, "");
}

function getOwnerNumbers() {
  const fromEnv = (process.env.OWNER_NUMBER || "")
    .split(",")
    .map(normalizeNumber)
    .filter((n) => n.length >= 8);
  if (fromEnv.length > 0) {
    return [...new Set(fromEnv)];
  }
  const fromConfig = Array.isArray(config.owner?.numbers) ? config.owner.numbers : [];
  const fromConfigEnv = normalizeNumber(config.OWNER_NUMBER || "");
  return [...new Set([...fromConfig.map(normalizeNumber), fromConfigEnv].filter((n) => n.length >= 8))];
}
function getTextFromMsg(msg) {
  const m = msg.message || {};
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    ""
  );
}

async function downloadMediaBuffer(mediaMsg, type) {
  const stream = await downloadContentFromMessage(mediaMsg, type);
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function startBot() {
  if (!fs.existsSync(SESSION_DIR)) {
    fs.mkdirSync(SESSION_DIR, { recursive: true });
  }

  const { state, saveCreds } = await useMultiFileAuthState(SESSION_DIR);
  const { version } = await fetchLatestBaileysVersion();

const sock = makeWASocket({
  version,
  logger: pino({ level: "silent" }),
  printQRInTerminal: false,
  browser: ["Ubuntu", "Chrome", "20.0.04"],
  auth: state,
});
if (!sock.authState.creds.registered && !pairingRequested) {
  const owners = getOwnerNumbers();
  const rawNumber = String(owners[0] || "").replace(/\D/g, "");

  if (!rawNumber || rawNumber.length < 8) {
    console.log("❌ أضف OWNER_NUMBER صحيح في Railway Variables");
    return;
  }

  pairingRequested = true;

  setTimeout(async () => {
    try {
      const code = await sock.requestPairingCode(rawNumber);

      console.log("====================================");
      console.log("📲 رقم الهاتف:", rawNumber);
      console.log("🔑 كود الربط:", code.match(/.{1,4}/g)?.join("-") || code);
      console.log("👉 WhatsApp > Linked Devices > Link with phone number instead");
      console.log("====================================");

    } catch (err) {
      console.error("❌ Pairing Error:", err.message || err);
      pairingRequested = false;
    }
  }, 15000);
}


  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("connection.update", async (update) => {
    const { connection, lastDisconnect } = update;
    if (connection === "open") {
      pairingRequested = false;
      const botName = config.botname || config.BOT_NAME || "MEHDI-BOT";
      console.log(`✅ تم ربط ${botName} بنجاح!`);
            const myJid = sock.user.id.split(":")[0] + "@s.whatsapp.net";

      await sock.sendMessage(myJid, {
        text: `✅ *${botName}* متصل الآن ويعمل بنجاح!\nاكتب *${runtimePrefix}menu* لعرض جميع الأوامر.`
      }).catch(() => {});
    }

    if (connection === "close") {
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const isLoggedOut = statusCode === DisconnectReason.loggedOut;

      console.log("⚠️ انقطع الاتصال:", statusCode);

      if (!isLoggedOut && sock.authState.creds.registered) {
        console.log("⏳ إعادة الاتصال بعد 5 ثوانٍ...");
        await delay(5000);
        startBot();
      } else if (isLoggedOut) {
        console.log("❌ تم تسجيل الخروج. خاص إعادة الربط.");
      } else {
        console.log("⛔ الجلسة غير مربوطة. توقف إعادة المحاولة.");
      }
    }
  });

  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type !== "notify") return;
    const msg = messages[0];
    if (!msg || !msg.message || msg.key.remoteJid === "status@broadcast") return;

    const from = msg.key.remoteJid;
    const isGroup = from.endsWith("@g.us");
    const senderJid = msg.key.fromMe
      ? (sock.user.id.split(":")[0] + "@s.whatsapp.net")
      : (msg.key.participant || from);
    const senderNum = normalizeNumber(senderJid.split("@")[0]);
    const owners = getOwnerNumbers();
    const isOwner = msg.key.fromMe || owners.includes(senderNum);

   const body = getTextFromMsg(msg).trim();

let metadata = null;
let isAdmin = false;
let isBotAdmin = false;

if (isGroup) {
  metadata = await sock.groupMetadata(from).catch(() => null);

  const participants = metadata?.participants || [];
  const botNum = normalizeNumber(sock.user.id.split(":")[0]);

  const adminNums = participants
    .filter(p => Boolean(p.admin))
    .map(p => normalizeNumber(p.id.split("@")[0]));
    isAdmin = isOwner || adminNums.includes(senderNum);
isBotAdmin = adminNums.includes(botNum);

console.log("ADMIN DEBUG:", {
  senderNum,
  botNum,
  adminNums,
  participants: participants.map(p => ({
    id: p.id,
    admin: p.admin
  }))
});
}
// GLOBAL ANTI-LINK
if (antiLinkEnabled && isGroup && !msg.key.fromMe && linkRegex.test(body)) {
  try {
    const sender = msg.key.participant || senderJid;
    const senderNumCheck = normalizeNumber(sender.split("@")[0]);

    const senderIsAdmin = (metadata?.participants || []).some(p =>
      normalizeNumber(p.id.split("@")[0]) === senderNumCheck &&
      (p.admin === "admin" || p.admin === "superadmin")
    );

    if (!senderIsAdmin && isBotAdmin) {
      await sock.sendMessage(from, { delete: msg.key });

      await sock.sendMessage(from, {
        text: `🚫 @${sender.split("@")[0]}\nممنوع إرسال الروابط!`,
        mentions: [sender]
      });
    } else if (!senderIsAdmin && !isBotAdmin) {
      console.log("⚠️ البوت ليس Admin ولا يستطيع حذف الرابط.");
    }

  } catch (err) {
    console.error("Anti-Link Error:", err);
  }
}

if (!body.startsWith(runtimePrefix)) return;

if (botMode === "self" && !isOwner) return; 

    const withoutPrefix = body.slice(runtimePrefix.length).trim();
    const [rawCmd, ...args] = withoutPrefix.split(/\s+/);
    const command = (rawCmd || "").toLowerCase();
    const text = args.join(" ").trim();
    const quoted = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;
    const mentioned = msg.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
    const reply = (txt) => sock.sendMessage(from, { text: txt }, { quoted: msg });

    const botName = config.botname || config.BOT_NAME || "MEHDI-BOT";
    const ownerName = config.owner?.name || process.env.OWNER_NAME || "MEHDI";
    const ownerNum = owners[0] || "";

    try {
     switch (command) {
        case "menu":
        case "help": {
        const p = runtimePrefix;

  await sock.sendMessage(from, {
    image: { url: "https://raw.githubusercontent.com/mahdomabrouk6-cell/MEHDI-BOT/refs/heads/main/IMG-20260604-WA0227.jpg" },
    caption: "🤖 MEHDI-BOT"
  }, { quoted: msg });

  await reply(
`🤖 *${botName}* (Mode: ${botMode})
Prefix: *${p}* | Uptime: *${formatUptime(Date.now() - START_TIME)}*

📌 *الأساسية:*
• ${p}ping | ${p}runtime | ${p}alive
• ${p}owner | ${p}botinfo | ${p}jid

👥 *المجموعات:*
• ${p}groupinfo | ${p}admins | ${p}link | ${p}revoke
• ${p}tagall [نص] | ${p}hidetag [نص]
• ${p}antilink [on|off]
• ${p}kick @منشن | ${p}promote @منشن | ${p}demote @منشن
• ${p}mute | ${p}unmute | ${p}setname [اسم] | ${p}setdesc [وصف]

🛠️ *الأدوات والبحث:*
• ${p}say [نص] | ${p}reverse [نص] | ${p}len [نص]
• ${p}calc [عملية] | ${p}time | ${p}date
• ${p}wiki [بحث] | ${p}translate [en/ar/fr] [نص]
• ${p}qr [نص]

🖼️ *الميديا:*
• ${p}sticker (رد على صورة/فيديو)
• ${p}toimg (رد على ملصق)
• ${p}vv (رد على عرض مرة واحدة)
• ${p}pp [@منشن]

👑 *المالك:*
• ${p}mode [public|self]
• ${p}setprefix [رمز]
• ${p}restart`
          );
          break;
        }
        case "ping": {
          const t0 = Date.now();
          await reply("🏓 Pong!");
          await reply(`⚡ السرعة: *${Date.now() - t0} ms*`);
          break;
        }

        case "runtime":
        case "uptime":
          await reply(`⏱️ مدة التشغيل: *${formatUptime(Date.now() - START_TIME)}*`);
          break;

        case "alive":
          await reply(config.ALIVE_MESSAGE || `🟢 *${botName}* شغال الآن!`);
          break;

        case "owner":
          await reply(`👤 المالك: *${ownerName}*\n📞 الرقم: ${ownerNum ? "+" + ownerNum : "غير محدد"}`);
          break;

        case "botinfo":
          await reply(
            `🤖 الاسم: *${botName}*\n⚙️ الوضع: *${botMode}*\n⌨️ البادئة: *${runtimePrefix}*\n⏱️ التشغيل: *${formatUptime(Date.now() - START_TIME)}*`
          );
          break;

        case "jid": {
          const target = msg.message?.extendedTextMessage?.contextInfo?.participant || from;
          await reply(`🆔 JID: \`${target}\``);
          break;
        }

        case "say":
          if (!text) return reply(`اكتب: ${runtimePrefix}say مرحبا`);
          await sock.sendMessage(from, { text });
          break;

        case "reverse":
          if (!text) return reply(`اكتب: ${runtimePrefix}reverse نص`);
          await reply([...text].reverse().join(""));
          break;

        case "len":
          if (!text) return reply(`اكتب: ${runtimePrefix}len نص`);
          await reply(`📏 الطول: *${text.length}* حرف | الكلمات: *${text.split(/\s+/).length}*`);
          break;

        case "calc": {
          if (!text || !/^[0-9+\-*/().%\s]+$/.test(text)) {
            return reply(`مثال: ${runtimePrefix}calc (12 + 8) * 3`);
          }
          const result = Function(`"use strict"; return (${text});`)();
          await reply(`🧮 النتيجة: *${result}*`);
          break;
        }

        case "time":
          await reply(`🕒 الوقت: *${new Date().toLocaleTimeString("ar-MA")}*`);
          break;

        case "date":
          await reply(`📅 التاريخ: *${new Date().toLocaleDateString("ar-MA")}*`);
          break;

        case "qr":
          if (!text) return reply(`اكتب: ${runtimePrefix}qr https://example.com`);
          await sock.sendMessage(from, {
            image: { url: `https://api.qrserver.com/v1/create-qr-code/?size=512x512&data=${encodeURIComponent(text)}` },
            caption: `🔳 QR: ${text}`
          }, { quoted: msg });
          break;

        case "wiki": {
          if (!text) return reply(`اكتب: ${runtimePrefix}wiki المغرب`);
          const res = await fetch(`https://ar.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(text)}`);
          const data = await res.json().catch(() => ({}));
          if (!data.extract) return reply("❌ لم يتم العثور على نتيجة.");
          await reply(`📚 *${data.title}*\n\n${data.extract}`);
          break;
        }

        case "translate": {
          const [lang, ...rest] = args;
          const q = rest.join(" ");
          if (!lang || !q) return reply(`مثال: ${runtimePrefix}translate en مرحبا بك`);
          const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(lang)}&dt=t&q=${encodeURIComponent(q)}`;
          const res = await fetch(url);
          const json = await res.json().catch(() => null);
          const translated = json?.[0]?.map((x) => x[0]).join("");
          if (!translated) return reply("❌ تعذرت الترجمة.");
          await reply(`🌐 (${lang}):\n${translated}`);
          break;
        }

        case "groupinfo": {
          if (!isGroup) return reply("❌ هذا الأمر للمجموعات فقط.");
          await reply(
            `👥 الاسم: *${metadata.subject}*\n👤 الأعضاء: *${metadata.participants.length}*\n📝 الوصف:\n${metadata.desc || "لا يوجد"}`
          );
          break;
        }

        case "admins": {
          if (!isGroup) return reply("❌ هذا الأمر للمجموعات فقط.");
          const admins = metadata.participants.filter((p) => p.admin);
          const mentions = admins.map((p) => p.id);
          const list = admins.map((p, i) => `${i + 1}. @${p.id.split("@")[0]}`).join("\n");
          await sock.sendMessage(from, { text: `🛡️ *مشرفو المجموعة:*\n${list}`, mentions }, { quoted: msg });
          break;
        }

        case "link": {
          if (!isGroup) return reply("❌ هذا الأمر للمجموعات فقط.");
          if (!isBotAdmin) return reply("❌ اجعل البوت مشرفًا أولًا.");
          const code = await sock.groupInviteCode(from);
          await reply(`🔗 رابط المجموعة:\nhttps://chat.whatsapp.com/${code}`);
          break;
        }

        case "revoke": {
          if (!isGroup) return reply("❌ هذا الأمر للمجموعات فقط.");
          if (!isAdmin || !isBotAdmin) return reply("❌ يتطلب صلاحية مشرف لك وللبوت.");
          const code = await sock.groupRevokeInvite(from);
          await reply(`♻️ تم تجديد الرابط:\nhttps://chat.whatsapp.com/${code}`);
          break;
        }

        case "tagall": {
          if (!isGroup) return reply("❌ هذا الأمر للمجموعات فقط.");
          if (!isAdmin) return reply("❌ للمشرفين فقط.");
          const mentions = metadata.participants.map((p) => p.id);
          const lines = mentions.map((id) => `• @${id.split("@")[0]}`).join("\n");
          await sock.sendMessage(from, { text: `📣 *${text || "نداء للجميع"}*\n\n${lines}`, mentions }, { quoted: msg });
          break;
        }

        case "hidetag": {
          if (!isGroup) return reply("❌ هذا الأمر للمجموعات فقط.");
          if (!isAdmin) return reply("❌ للمشرفين فقط.");
          const mentions = metadata.participants.map((p) => p.id);
          await sock.sendMessage(from, { text: text || "📣", mentions });
          break;
        }

        case "kick": {
          if (!isGroup) return reply("❌ هذا الأمر للمجموعات فقط.");
          if (!isAdmin || !isBotAdmin) return reply("❌ يتطلب صلاحية مشرف لك وللبوت.");
          const target = mentioned[0] || msg.message?.extendedTextMessage?.contextInfo?.participant;
          if (!target) return reply(`منشن العضو: ${runtimePrefix}kick @user`);
          await sock.groupParticipantsUpdate(from, [target], "remove");
          await reply("✅ تم الطرد.");
          break;
        }

        case "promote": {
          if (!isGroup) return reply("❌ هذا الأمر للمجموعات فقط.");
          if (!isAdmin || !isBotAdmin) return reply("❌ يتطلب صلاحية مشرف لك وللبوت.");
          const target = mentioned[0] || msg.message?.extendedTextMessage?.contextInfo?.participant;
          if (!target) return reply(`منشن العضو: ${runtimePrefix}promote @user`);
          await sock.groupParticipantsUpdate(from, [target], "promote");
          await reply("✅ تم الترقية إلى مشرف.");
          break;
        }

        case "demote": {
          if (!isGroup) return reply("❌ هذا الأمر للمجموعات فقط.");
          if (!isAdmin || !isBotAdmin) return reply("❌ يتطلب صلاحية مشرف لك وللبوت.");
          const target = mentioned[0] || msg.message?.extendedTextMessage?.contextInfo?.participant;
          if (!target) return reply(`منشن العضو: ${runtimePrefix}demote @user`);
          await sock.groupParticipantsUpdate(from, [target], "demote");
          await reply("✅ تم إزالة الإشراف.");
          break;
        }

        case "mute": {
          if (!isGroup) return reply("❌ هذا الأمر للمجموعات فقط.");
          if (!isAdmin || !isBotAdmin) return reply("❌ يتطلب صلاحية مشرف لك وللبوت.");
          await sock.groupSettingUpdate(from, "announcement");
          await reply("🔇 تم قفل المجموعة.");
          break;
        }

        case "unmute": {
          if (!isGroup) return reply("❌ هذا الأمر للمجموعات فقط.");
          if (!isAdmin || !isBotAdmin) return reply("❌ يتطلب صلاحية مشرف لك وللبوت.");
          await sock.groupSettingUpdate(from, "not_announcement");
          await reply("🔊 تم فتح المجموعة.");
          break;
        }

        case "setname": {
          if (!isGroup) return reply("❌ هذا الأمر للمجموعات فقط.");
          if (!isAdmin || !isBotAdmin) return reply("❌ يتطلب صلاحية مشرف لك وللبوت.");
          if (!text) return reply(`اكتب: ${runtimePrefix}setname الاسم الجديد`);
          await sock.groupUpdateSubject(from, text);
          await reply("✅ تم تغيير اسم المجموعة.");
          break;
        }

        case "setdesc": {
          if (!isGroup) return reply("❌ هذا الأمر للمجموعات فقط.");
          if (!isAdmin || !isBotAdmin) return reply("❌ يتطلب صلاحية مشرف لك وللبوت.");
          if (!text) return reply(`اكتب: ${runtimePrefix}setdesc الوصف الجديد`);
          await sock.groupUpdateDescription(from, text);
          await reply("✅ تم تغيير وصف المجموعة.");
          break;
        }

         case "play": {
  if (!text) {
    return reply(`🎵 اكتب: ${runtimePrefix}play اسم الأغنية`);
  }

  try {
    await reply("🔎 كنقلب على الأغنية...");

    const search = await yts(text);
    const video = search.videos?.[0];

    if (!video) {
      return reply("❌ ملقيتش الأغنية.");
    }

    await reply(
      `🎵 *${video.title}*\n👤 ${video.author.name}\n⏱️ ${video.timestamp}\n\n⏳ جاري تحميل الصوت...`
    );

    const result = await gifted.ytmp3(video.url);

    if (!result?.success || !result?.result?.download_url) {
      return reply("❌ فشل تحميل الأغنية، حاول مرة أخرى.");
    }

    const audioResponse = await axios.get(
      result.result.download_url,
      {
        responseType: "arraybuffer",
        timeout: 120000,
        maxContentLength: 25 * 1024 * 1024
      }
    );

    const audioBuffer = Buffer.from(audioResponse.data);

    await sock.sendMessage(
      from,
      {
        audio: audioBuffer,
        mimetype: "audio/mpeg",
        fileName: `${video.title}.mp3`,
        ptt: false
      },
      { quoted: msg }
    );

  } catch (err) {
    console.error("PLAY ERROR:", err);
    await reply("❌ وقع مشكل أثناء تحميل الأغنية.");
  }

  break;
         }
         
         case "sticker": {
  const media = quoted?.imageMessage || quoted?.videoMessage;

  if (!media) {
    return reply(`📌 رد على صورة أو فيديو بـ ${runtimePrefix}sticker`);
  }

  const mediaType = quoted.imageMessage ? "image" : "video";
  const buffer = await downloadMediaBuffer(media, mediaType);

  const sticker = new Sticker(buffer, {
    pack: "9oraydis-BOT",
    author: "9oraydis",
    type: StickerTypes.FULL,
    quality: 70
  });

  const stickerBuffer = await sticker.toBuffer();

  await sock.sendMessage(
    from,
    { sticker: stickerBuffer },
    { quoted: msg }
  );

  break;
         }
         
        case "toimg": {
          const stk = quoted?.stickerMessage;
          if (!stk) return reply(`رد على ملصق بـ ${runtimePrefix}toimg`);
          const buf = await downloadMediaBuffer(stk, "sticker");
          await sock.sendMessage(from, { image: buf, caption: "🖼️" }, { quoted: msg });
          break;
        }

        case "vv": {
          const vwo = quoted?.viewOnceMessageV2?.message || quoted?.viewOnceMessage?.message || quoted;
          const img = vwo?.imageMessage;
          const vid = vwo?.videoMessage;
          const aud = vwo?.audioMessage;
          if (img) {
            const buf = await downloadMediaBuffer(img, "image");
            await sock.sendMessage(from, { image: buf, caption: img.caption || "" }, { quoted: msg });
          } else if (vid) {
            const buf = await downloadMediaBuffer(vid, "video");
            await sock.sendMessage(from, { video: buf, caption: vid.caption || "" }, { quoted: msg });
          } else if (aud) {
            const buf = await downloadMediaBuffer(aud, "audio");
            await sock.sendMessage(from, { audio: buf, ptt: aud.ptt || false }, { quoted: msg });
          } else {
            await reply(`رد على رسالة عرض مرة واحدة بـ ${runtimePrefix}vv`);
          }
          break;
        }

        case "pp": {
          const target = mentioned[0] || msg.message?.extendedTextMessage?.contextInfo?.participant || senderJid;
          const url = await sock.profilePictureUrl(target, "image").catch(() => null);
          if (!url) return reply("❌ لا توجد صورة بروفايل.");
          await sock.sendMessage(from, { image: { url }, caption: `🖼️ @${target.split("@")[0]}`, mentions: [target] }, { quoted: msg });
          break;
        }
          
case "antilink": {
  if (!isOwner) return reply("❌ للمالك فقط.");

  const option = (args[0] || "").toLowerCase();

  if (!["on", "off"].includes(option)) {
    return reply(`اكتب: ${runtimePrefix}antilink on أو off`);
  }

  antiLinkEnabled = option === "on";

  await reply(
    antiLinkEnabled
      ? "✅ تم تفعيل منع الروابط."
      : "❌ تم إيقاف منع الروابط."
  );
  break;
}

         case "mode": {
          if (!isOwner) return reply("❌ للمالك فقط.");
         const nextMode = (args[0] || "").toLowerCase();
          if (!["public", "self"].includes(nextMode)) return reply(`اكتب: ${runtimePrefix}mode public أو self`);
          botMode = nextMode;
          await reply(`⚙️ تم تغيير الوضع إلى *${botMode}*`);
          break;
         }

        case "setprefix": {
          if (!isOwner) return reply("❌ للمالك فقط.");
          if (!args[0]) return reply(`اكتب: ${runtimePrefix}setprefix !`);
          runtimePrefix = args[0];
          await reply(`⌨️ تم تغيير البادئة إلى *${runtimePrefix}*`);
          break;
        }

        case "restart": {
          if (!isOwner) return reply("❌ للمالك فقط.");
          await reply("♻️ جاري إعادة تشغيل البوت...");
          process.exit(0);
        }
      }
    } catch (err) {
      console.error(`خطأ في الأمر [${command}]:`, err);
      await reply(`❌ وقع خطأ في تنفيذ *${runtimePrefix}${command}*`).catch(() => {});
    }
  });
}

startBot();
