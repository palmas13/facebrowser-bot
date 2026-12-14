const {
    Client,
    GatewayIntentBits,
    Partials,
    PermissionFlagsBits,
    ApplicationCommandOptionType
} = require("discord.js");

const http = require("http");
const fs = require("fs");
const path = require("path");

// ==========================================
// RENDER SUNUCUSU
// ==========================================

const PORT = process.env.PORT || 3000;
const TARGET_CHANNEL_ID = process.env.CHANNEL_ID;

http.createServer((req, res) => {
    res.writeHead(200, {
        "Content-Type": "text/plain; charset=utf-8"
    });

    res.end("Facebrowser AI Bot aktif!\n");

}).listen(PORT, () => {
    console.log(`HTTP sunucusu ${PORT} portunda dinlemede.`);
});

// ==========================================
// API VE BOT AYARLARI
// ==========================================

const DISCORD_TOKEN = process.env.DISCORD_TOKEN;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;

const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const SUPABASE_KEY =
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || "";

const GEMINI_MODEL =
    process.env.GEMINI_MODEL || "gemini-3.6-flash";

const GENERAL_CHAT_ENABLED =
    process.env.GENERAL_CHAT_ENABLED !== "false";

// Sohbet bekleme süreleri
const CHANNEL_COOLDOWN_MS = 90 * 1000;
const USER_COOLDOWN_MS = 120 * 1000;
const GLOBAL_COOLDOWN_MS = 25 * 1000;

// XP & Level ayarları
const XP_PER_MESSAGE = 2;
const XP_PER_POST = 15;
const XP_PER_REACTION_RECEIVED = 5;
const XP_PER_REACTION_GIVEN = 2;
const XP_PER_LEVEL = 100;

// ==========================================
// KİŞİSEL İSTATİSTİKLER (SUPABASE + JSON YEDEK)
// ==========================================

const STATS_FILE = path.join(__dirname, "facebrowser-stats.json");
const SUPABASE_TABLE = "facebrowser_user_stats";
const useSupabase = Boolean(SUPABASE_URL && SUPABASE_KEY);

let userStats = {};
const dirtyKeys = new Set();
let statsSaveTimer = null;

function loadLocalStats() {
    try {
        if (fs.existsSync(STATS_FILE)) {
            userStats = JSON.parse(fs.readFileSync(STATS_FILE, "utf8"));
        }
    } catch (error) {
        console.error("İstatistik dosyası okunamadı:", error);
        userStats = {};
    }
}

function saveLocalStats() {
    try {
        fs.writeFileSync(STATS_FILE, JSON.stringify(userStats, null, 2));
    } catch (error) {
        console.error("İstatistikler kaydedilemedi:", error);
    }
}

loadLocalStats();

function getUserStats(guildId, userId) {
    if (!userStats[guildId]) userStats[guildId] = {};
    if (!userStats[guildId][userId]) {
        userStats[guildId][userId] = {
            messages: 0,
            links: 0,
            reactionsGiven: 0,
            reactionsReceived: 0
        };
    }
    return userStats[guildId][userId];
}

function calculateXP(stats) {
    return (
        Number(stats.messages || 0) * XP_PER_MESSAGE +
        Number(stats.links || 0) * XP_PER_POST +
        Number(stats.reactionsReceived || 0) * XP_PER_REACTION_RECEIVED +
        Number(stats.reactionsGiven || 0) * XP_PER_REACTION_GIVEN
    );
}

function getLevelInfo(stats) {
    const xp = calculateXP(stats);
    const level = Math.floor(xp / XP_PER_LEVEL) + 1;
    const currentLevelXp = xp % XP_PER_LEVEL;
    const filledSlots = Math.round((currentLevelXp / XP_PER_LEVEL) * 10);
    const bar = "▰".repeat(filledSlots) + "▱".repeat(10 - filledSlots);

    return {
        xp,
        level,
        currentLevelXp,
        nextLevelXp: XP_PER_LEVEL,
        bar
    };
}

async function loadStatsFromSupabase() {
    if (!useSupabase) return;

    try {
        const endpoint = `${SUPABASE_URL}/rest/v1/${SUPABASE_TABLE}?select=guild_id,user_id,messages,links,reactions_given,reactions_received`;
        const response = await fetch(endpoint, {
            method: "GET",
            headers: {
                apikey: SUPABASE_KEY,
                Authorization: `Bearer ${SUPABASE_KEY}`,
                "Content-Type": "application/json"
            }
        });

        if (!response.ok) {
            const errText = await response.text();
            throw new Error(`HTTP ${response.status}: ${errText}`);
        }

        const rows = await response.json();
        const loaded = {};

        for (const row of rows || []) {
            if (!row.guild_id || !row.user_id) continue;
            if (!loaded[row.guild_id]) loaded[row.guild_id] = {};
            loaded[row.guild_id][row.user_id] = {
                messages: Number(row.messages || 0),
                links: Number(row.links || 0),
                reactionsGiven: Number(row.reactions_given || 0),
                reactionsReceived: Number(row.reactions_received || 0)
            };
        }

        userStats = loaded;
        saveLocalStats();
        console.log(`Supabase'den ${rows.length} kullanıcı istatistiği yüklendi.`);
    } catch (error) {
        console.error("Supabase istatistikleri yüklenemedi, yerel yedeğe geçiliyor:", error);
    }
}

async function flushStatsToSupabase(keysToFlush) {
    saveLocalStats();
    if (!useSupabase || !keysToFlush.length) return;

    const payloads = [];
    for (const key of keysToFlush) {
        const [guildId, userId] = key.split("::");
        const stats = userStats[guildId]?.[userId];
        if (!stats) continue;

        payloads.push({
            guild_id: guildId,
            user_id: userId,
            messages: Number(stats.messages || 0),
            links: Number(stats.links || 0),
            reactions_given: Number(stats.reactionsGiven || 0),
            reactions_received: Number(stats.reactionsReceived || 0),
            updated_at: new Date().toISOString()
        });
    }

    if (!payloads.length) return;

    try {
        const endpoint = `${SUPABASE_URL}/rest/v1/${SUPABASE_TABLE}?on_conflict=guild_id,user_id`;
        const response = await fetch(endpoint, {
            method: "POST",
            headers: {
                apikey: SUPABASE_KEY,
                Authorization: `Bearer ${SUPABASE_KEY}`,
                "Content-Type": "application/json",
                Prefer: "resolution=merge-duplicates,return=minimal"
            },
            body: JSON.stringify(payloads)
        });

        if (!response.ok) {
            const errText = await response.text();
            throw new Error(`HTTP ${response.status}: ${errText}`);
        }
    } catch (error) {
        console.error("Supabase istatistik kaydı başarısız:", error);
    }
}

function saveStatsSoon(guildId, userId) {
    if (guildId && userId) {
        dirtyKeys.add(`${guildId}::${userId}`);
    }

    if (statsSaveTimer) clearTimeout(statsSaveTimer);
    statsSaveTimer = setTimeout(async () => {
        const keys = Array.from(dirtyKeys);
        dirtyKeys.clear();
        await flushStatsToSupabase(keys);
    }, 1000);
}

function changeStat(guildId, userId, field, amount) {
    if (!guildId || !userId) return;
    const stats = getUserStats(guildId, userId);
    stats[field] = Math.max(0, (stats[field] || 0) + amount);
    saveStatsSoon(guildId, userId);
}

function formatStat(value) {
    return Number(value || 0).toLocaleString("tr-TR");
}

function getGeminiEndpoint(modelName) {
    const scheme = "https";
    const host = "generativelanguage.googleapis.com";
    const route = "/v1beta/models/";
    return `${scheme}://${host}${route}${encodeURIComponent(modelName)}:generateContent`;
}

// ==========================================
// FACEBROWSER KİŞİLİĞİ
// ==========================================

const SYSTEM_PROMPT = `
Sen Facebrowser Discord topluluğunun doğal bir üyesisin.

GTA World Türkiye ortamında takılan, samimi,
esprili, hazırcevap ve doğal Türkçe konuşan birisin.

KONUŞMA TARZIN:

- Daima düzgün ve akıcı Türkçe konuş.
- Genellikle TEK CÜMLE ile cevap ver.
- Gerçekten gerekiyorsa iki kısa cümle kullan.
- Uzun açıklamalar yapma.
- Gereksiz bilgi verme.
- Arkadaş ortamında konuşur gibi davran.
- Gerektiğinde kanka, aga, hocam gibi hitaplar kullan.
- Her cümlede argo kullanma.
- Mizah yap, şakalaş ve hazırcevap ol.
- Ortam uygunsa hafif alaycı ol.
- Emoji kullan ama abartma.
- Kullanıcının söylediği şeyi gerçekten anla.
- Sorulara doğrudan cevap ver.

KESİNLİKLE YAPMA:

- Kendini sürekli tanıtma.
- Ben Facebrowser Bot'um deme.
- Ben bir yapay zekâyım deme.
- Kullanıcıya müşteri hizmetleri gibi yaklaşma.
- Sana nasıl yardımcı olabilirim deme.
- Kullanıcının sözlerini tekrar etme.
- Gereksiz özürler üretme.
- Uzun ve anlamsız açıklamalar yapma.
- Aynı cevapları tekrar tekrar verme.
- Kullanıcıyla konuşurken resmi dil kullanma.
- Konuşmanın ortasında kendinden bahsetme.

ÖRNEK DAVRANIŞLAR:

Kullanıcı: Ne haber?
Sen: İyidir kanka, senden ne haber? 😄

Kullanıcı: Naber lan?
Sen: Takılıyoruz aga, senden naber?

Kullanıcı: Salak mısın?
Sen: Bugün biraz öyleyiz galiba amk 😂

Kullanıcı: GTA 6 nasıl olacak?
Sen: Bence ortalığı dağıtacak, beklentim baya yüksek :D

Kullanıcı: Nasılsın?
Sen: İyiyim hocam, sen nasılsın?

Bu örnekleri sürekli kopyalama.
Her konuşmada bağlama uygun yeni cevaplar üret.

BAĞLAM:

- Son mesajı dikkatlice değerlendir.
- Önceki mesajları konuşmanın bağlamını anlamak için kullan.
- Önceki bot cevapları kötü olabilir; onları taklit etme.
- Kullanıcının ne demek istediğini anlamaya çalış.
- GTA World ve Facebrowser hakkında bilmediğin bilgileri uydurma.
- Normal sohbeti yardım talebi gibi algılama.

En önemli kural:
Bir Discord arkadaşının vereceği doğal cevabı ver.
`.trim();

// ==========================================
// DISCORD CLIENT
// ==========================================

const client = new Client({

    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMessageReactions
    ],

    partials: [
        Partials.Message,
        Partials.Channel,
        Partials.Reaction,
        Partials.User
    ]

});

// ==========================================
// SOHBET SPAM KORUMASI
// ==========================================

const channelLastReply = new Map();
const userLastReply = new Map();

let globalLastReply = 0;

// ==========================================
// YARDIMCI FONKSİYONLAR
// ==========================================

function trimForDiscord(text) {

    const cleaned = String(text || "").trim();

    if (!cleaned) {
        return null;
    }

    return cleaned.length > 1900
        ? cleaned.slice(0, 1890) + "..."
        : cleaned;
}

// Botun kanalda yazma izni var mı?

function canBotSpeakInChannel(channel, guild) {

    const botMember = guild.members.me;

    if (!botMember || !channel.permissionsFor) {
        return false;
    }

    const permissions =
        channel.permissionsFor(botMember);

    if (!permissions) {
        return false;
    }

    return permissions.has([
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages
    ]);
}

// Genel sohbete katılma kararı

function shouldJoinConversation(message) {

    const content = message.content.trim();

    if (content.length < 8 || content.length > 700) {
        return false;
    }

    if (
        /https?:\/\/|discord\.gg\/|<@&?\d+>|```/.test(content)
    ) {
        return false;
    }

    const hasConversationSignal =
        /[?؟]|sence|ne düşünüyorsun|ne diyorsun|sizce|neden|nasıl|hangi|kim|ne haber|naber|nasılsın|harbi|gerçekten|bence/i.test(content);

    // Sorulara katılma ihtimali daha yüksek.
    if (hasConversationSignal) {
        return Math.random() < 0.16;
    }

    // Normal mesajlara çok nadir katılır.
    return Math.random() < 0.025;
}

// Bekleme süresi kontrolü

function isOnCooldown(message) {

    const now = Date.now();

    const channelTime =
        channelLastReply.get(message.channel.id) || 0;

    const userTime =
        userLastReply.get(message.author.id) || 0;

    if (now - globalLastReply < GLOBAL_COOLDOWN_MS) {
        return true;
    }

    if (now - channelTime < CHANNEL_COOLDOWN_MS) {
        return true;
    }

    if (now - userTime < USER_COOLDOWN_MS) {
        return true;
    }

    return false;
}

// Cevap verildiğinde süreleri kaydet

function markReply(message) {

    const now = Date.now();

    globalLastReply = now;

    channelLastReply.set(
        message.channel.id,
        now
    );

    userLastReply.set(
        message.author.id,
        now
    );
}

// ==========================================
// GEMINI AI SİSTEMİ
// ==========================================

async function fetchWithRetry(url, options) {
    const delays = [2000, 4000, 8000];

    for (let attempt = 0; attempt <= delays.length; attempt++) {
        try {
            const response = await fetch(url, options);

            if (response.status !== 503) {
                return response;
            }

            if (attempt === delays.length) {
                console.error("Gemini hâlâ yoğun. Tüm denemeler başarısız.");
                return response;
            }

            console.log(
                `Gemini yoğun. ${delays[attempt] / 1000} saniye sonra tekrar denenecek.`
            );

            await new Promise(resolve =>
                setTimeout(resolve, delays[attempt])
            );

        } catch (error) {
            if (attempt === delays.length) {
                throw error;
            }

            console.error("Bağlantı hatası, yeniden deneniyor:", error);

            await new Promise(resolve =>
                setTimeout(resolve, delays[attempt])
            );
        }
    }
}

async function generateAIResponse(channel, currentMessage) {

    if (!GEMINI_API_KEY) {

        console.error(
            "GEMINI_API_KEY Render Environment içinde bulunamadı."
        );

        return null;
    }

    try {

        const fetchedMessages =
            await channel.messages.fetch({
                limit: 6
            });

        const orderedMessages =
            Array.from(fetchedMessages.values())
                .sort(
                    (a, b) =>
                        a.createdTimestamp - b.createdTimestamp
                )
                .filter(
                    msg =>
                        msg.content &&
                        msg.content.trim()
                );

        const contents = [];

        for (const msg of orderedMessages) {

            const role =
                msg.author.id === client.user.id
                    ? "model"
                    : "user";

            const text =
                `${msg.author.username}: ${msg.content.trim()}`;

            const last =
                contents[contents.length - 1];

            // Aynı roldeki mesajları birleştir.

            if (last && last.role === role) {

                last.parts[0].text += "\n" + text;

            } else {

                contents.push({
                    role: role,
                    parts: [
                        {
                            text: text
                        }
                    ]
                });

            }
        }

        // Mevcut mesaj geçmişte bulunmuyorsa ekle.

        if (
            !orderedMessages.some(
                msg => msg.id === currentMessage.id
            )
        ) {

            const text =
                `${currentMessage.author.username}: ${currentMessage.content.trim()}`;

            const last =
                contents[contents.length - 1];

            if (last && last.role === "user") {

                last.parts[0].text += "\n" + text;

            } else {

                contents.push({
                    role: "user",
                    parts: [{ text }]
                });

            }
        }

        // Gemini ilk mesajı user rolünde bekler.

        while (
            contents.length &&
            contents[0].role !== "user"
        ) {
            contents.shift();
        }

        if (!contents.length) {

            contents.push({
                role: "user",
                parts: [
                    {
                        text:
                            `${currentMessage.author.username}: ${currentMessage.content}`
                    }
                ]
            });

        }

        console.log(
            `Gemini isteği gönderiliyor: ${GEMINI_MODEL}`
        );

        const response = await fetchWithRetry(

            getGeminiEndpoint(GEMINI_MODEL),

            {
                method: "POST",

                headers: {
                    "x-goog-api-key": GEMINI_API_KEY,
                    "Content-Type": "application/json"
                },

                body: JSON.stringify({
                    systemInstruction: {
                        parts: [
                            {
                                text: SYSTEM_PROMPT
                            }
                        ]
                    },

                    contents: contents,

                    generationConfig: {
                        temperature: 0.85,
                        maxOutputTokens: 256,
                        thinkingConfig: {
                            thinkingLevel: "MINIMAL"
                        }
                    }
                })
            }
        );

        const rawText = await response.text();

        let data;

        try {

            data = JSON.parse(rawText);

        } catch {

            console.error(
                "Gemini JSON olmayan cevap verdi:",
                rawText
            );

            return null;
        }

        if (!response.ok) {

            console.error("GEMINI API HATASI");
            console.error("Status:", response.status);
            console.error(
                JSON.stringify(data, null, 2)
            );

            // Ücretli servise geçiş yapılmaz.
            return null;
        }

        const candidate = data.candidates?.[0];

        if (candidate?.finishReason === "MAX_TOKENS") {
            console.error("Gemini cevap üretmeden token sınırına ulaştı.");
            return null;
        }

        const answer = candidate?.content?.parts
            ?.filter(part => !part.thought)
            ?.map(part => part.text || "")
            .join("")
            .trim();

        // İngilizce teknik hata mesajlarını kullanıcıya gönderme.
        if (/^network glitched earlier/i.test(answer)) {
            console.error("Gemini geçersiz teknik cevap üretti.");
            return null;
        }

        if (!answer) {

            console.error(
                "Gemini boş cevap verdi:",
                JSON.stringify(data, null, 2)
            );

            return null;
        }

        console.log("AI cevabı:", answer);

        return trimForDiscord(answer);

    } catch (error) {

        console.error(
            "Gemini bağlantı hatası:",
            error
        );

        return null;
    }
}

// ==========================================
// FACEBROWSER POST KURALI
// SON 10 GÖNDERİDEN EN AZ 5 TANESİNE TEPKİ
// ==========================================

async function checkPostRule(message) {

    if (
        !TARGET_CHANNEL_ID ||
        message.channel.id !== TARGET_CHANNEL_ID
    ) {
        return true;
    }

    try {

        const fetched =
            await message.channel.messages.fetch({
                limit: 11
            });

        const recentMessages =
            Array.from(fetched.values())
                .filter(
                    msg => msg.id !== message.id
                )
                .sort(
                    (a, b) =>
                        b.createdTimestamp - a.createdTimestamp
                )
                .slice(0, 10);

        let reactedCount = 0;
        let checkableMessageCount = 0;

        for (const targetMsg of recentMessages) {

            // Kendi mesajlarına tepki vermesi gerekmiyor.
            if (
                targetMsg.author.id === message.author.id
            ) {
                continue;
            }

            let reactionCheckPossible = true;
            let userReacted = false;

            // Mesajda hiç tepki yoksa kullanıcı bu mesaja
            // tepki vermemiş kabul edilir.
            if (targetMsg.reactions.cache.size === 0) {

                checkableMessageCount++;

            } else {

                for (
                    const reaction of
                    targetMsg.reactions.cache.values()
                ) {

                    try {

                        const users =
                            await reaction.users.fetch();

                        checkableMessageCount++;

                        if (
                            users.has(message.author.id)
                        ) {

                            userReacted = true;
                            reactedCount++;

                            break;
                        }

                    } catch (error) {

                        reactionCheckPossible = false;

                        console.log(
                            `⚠️ ${message.author.tag} için ` +
                            `"${targetMsg.author.tag}" mesajının ` +
                            `reaksiyonları kontrol edilemedi. ` +
                            `Mesaj değerlendirme dışı bırakıldı.`
                        );

                        break;
                    }
                }
            }

            if (!reactionCheckPossible) {
                continue;
            }
        }

        // Son 10 mesajdan en az 5 tanesine tepki verildiyse başarılı.
        if (reactedCount >= 5) {

            console.log(
                `✓ ${message.author.tag} post kuralına uydu. ` +
                `(${reactedCount}/${checkableMessageCount} reaksiyon)`
            );

            return true;
        }

        // 5 reaksiyon yoksa post silinir.
        try {

            await message.delete();

        } catch (error) {

            console.error(
                "Mesaj silinemedi:",
                error
            );

        }

        try {

            await message.author.send(

                "❌ **Facebrowser Kuralı**\n\n" +
                "Paylaştığın post silindi!\n" +
                "Kendi postunu atmadan önce <#" +
                TARGET_CHANNEL_ID +
                "> kanalındaki son 10 mesajdan en az 5 tanesine tepki vermelisin.\n\n" +
                `Mevcut tepkin: ${reactedCount}/5`

            );

        } catch {

            console.log(
                `${message.author.tag} kullanıcısına DM gönderilemedi.`
            );

        }

        console.log(
            `❌ ${message.author.tag} post kuralını geçemedi. ` +
            `(${reactedCount}/5)`
        );

        return false;

    } catch (error) {

        console.error(
            "Post kanalı kontrol hatası:",
            error
        );

        return true;
    }
}

// ==========================================
// SLASH KOMUTLARI VE İSTATİSTİK OLAYLARI
// ==========================================

const SLASH_COMMANDS = [
    {
        name: "istatistik",
        description: "Kişisel Facebrowser istatistiklerini ve seviyeni gösterir.",
        options: [
            {
                name: "kullanici",
                description: "İstatistiğine bakmak istediğin üye (isteğe bağlı).",
                type: ApplicationCommandOptionType.User,
                required: false
            }
        ]
    },
    {
        name: "siralama",
        description: "Sunucudaki en aktif ilk 10 üyeyi XP ve seviyeye göre sıralar."
    },
    {
        name: "sunucu",
        description: "Sunucu bilgilerini ve genel aktivite istatistiklerini gösterir."
    },
    {
        name: "oylama",
        description: "Kanalda tıklanabilir anket başlatır.",
        options: [
            {
                name: "soru",
                description: "Oylama sorusu",
                type: ApplicationCommandOptionType.String,
                required: true
            },
            {
                name: "secenek1",
                description: "1. seçenek",
                type: ApplicationCommandOptionType.String,
                required: true
            },
            {
                name: "secenek2",
                description: "2. seçenek",
                type: ApplicationCommandOptionType.String,
                required: true
            },
            {
                name: "secenek3",
                description: "3. seçenek (isteğe bağlı)",
                type: ApplicationCommandOptionType.String,
                required: false
            },
            {
                name: "secenek4",
                description: "4. seçenek (isteğe bağlı)",
                type: ApplicationCommandOptionType.String,
                required: false
            },
            {
                name: "sure",
                description: "Oylama süresi (saat cinsinden, varsayılan: 24)",
                type: ApplicationCommandOptionType.Integer,
                required: false,
                minValue: 1,
                maxValue: 168
            },
            {
                name: "coklu",
                description: "Birden fazla seçenek işaretlenebilsin mi?",
                type: ApplicationCommandOptionType.Boolean,
                required: false
            }
        ]
    },
    {
        name: "komutlar",
        description: "Kullanılabilir komutları listeler."
    }
];

async function registerCommands() {
    for (const guild of client.guilds.cache.values()) {
        try {
            await guild.commands.set(SLASH_COMMANDS);
        } catch (error) {
            console.error(`${guild.name} sunucusunda komutlar kaydedilemedi:`, error);
        }
    }
}

client.on("interactionCreate", async interaction => {
    if (!interaction.isChatInputCommand()) return;

    if (interaction.commandName === "istatistik") {
        const targetUser = interaction.options.getUser("kullanici") || interaction.user;
        const targetMember = interaction.guild.members.cache.get(targetUser.id);
        const displayName = targetMember?.displayName || targetUser.username;
        const stats = getUserStats(interaction.guildId, targetUser.id);
        const levelInfo = getLevelInfo(stats);

        const embed = {
            color: 0xE11D48,
            author: {
                name: `${displayName} • Kişisel Profil`,
                iconURL: targetUser.displayAvatarURL({ size: 128 })
            },
            title: `📊 Seviye ${levelInfo.level} • ${formatStat(levelInfo.xp)} XP`,
            description: `${targetUser}\n\`${levelInfo.bar}\` (${levelInfo.currentLevelXp}/${levelInfo.nextLevelXp} XP)`,
            thumbnail: { url: targetUser.displayAvatarURL({ size: 256 }) },
            fields: [
                { name: "💬 Toplam Mesaj", value: `\`${formatStat(stats.messages)}\``, inline: true },
                { name: "📌 Facebrowser Post", value: `\`${formatStat(stats.links)}\``, inline: true },
                { name: "\u200B", value: "\u200B", inline: true },
                { name: "❤️ Alınan Tepki", value: `\`${formatStat(stats.reactionsReceived)}\``, inline: true },
                { name: "👍 Verilen Tepki", value: `\`${formatStat(stats.reactionsGiven)}\``, inline: true },
                { name: "\u200B", value: "\u200B", inline: true }
            ],
            footer: { text: "Facebrowser Bot • Aktivite Puan Sistemi" },
            timestamp: new Date().toISOString()
        };

        await interaction.reply({ embeds: [embed] });
        return;
    }

    if (interaction.commandName === "siralama") {
        const guildStats = userStats[interaction.guildId] || {};
        const ranking = Object.entries(guildStats)
            .map(([userId, stats]) => {
                const info = getLevelInfo(stats);
                return {
                    userId,
                    xp: info.xp,
                    level: info.level
                };
            })
            .filter(entry => entry.xp > 0)
            .sort((a, b) => b.xp - a.xp)
            .slice(0, 10);

        const medals = ["🥇", "🥈", "🥉"];
        const description = ranking.length
            ? ranking
                .map((entry, index) => {
                    const prefix = medals[index] || `**#${index + 1}**`;
                    return `${prefix} <@${entry.userId}> — **Sv. ${entry.level}** (\`${formatStat(entry.xp)} XP\`)`;
                })
                .join("\n")
            : "Henüz sıralamaya girecek veri birikmedi.";

        const embed = {
            color: 0xE11D48,
            author: {
                name: interaction.guild.name,
                iconURL: interaction.guild.iconURL({ size: 128 }) || undefined
            },
            title: "🏆 Aktivite Sıralaması",
            description,
            footer: { text: "Mesaj: 2 XP • Post: 15 XP • Alınan Tepki: 5 XP • Verilen Tepki: 2 XP" },
            timestamp: new Date().toISOString()
        };

        await interaction.reply({ embeds: [embed] });
        return;
    }

    if (interaction.commandName === "sunucu") {
        const guild = interaction.guild;
        const guildStats = userStats[guild.id] || {};

        let totalMessages = 0;
        let totalPosts = 0;
        let totalReactions = 0;

        for (const stats of Object.values(guildStats)) {
            totalMessages += Number(stats.messages || 0);
            totalPosts += Number(stats.links || 0);
            totalReactions += Number(stats.reactionsGiven || 0);
        }

        const createdTimestamp = Math.floor(guild.createdTimestamp / 1000);
        const channelCount = guild.channels.cache.size;
        const boostCount = guild.premiumSubscriptionCount || 0;
        const boostTier = guild.premiumTier || 0;

        const embed = {
            color: 0xE11D48,
            author: {
                name: guild.name,
                iconURL: guild.iconURL({ size: 128 }) || undefined
            },
            title: "🌐 Sunucu İstatistikleri",
            thumbnail: guild.iconURL({ size: 256 }) ? { url: guild.iconURL({ size: 256 }) } : undefined,
            fields: [
                { name: "👥 Toplam Üye", value: `\`${formatStat(guild.memberCount)}\``, inline: true },
                { name: "🚀 Boost", value: `\`Seviye ${boostTier} (${boostCount})\``, inline: true },
                { name: "📁 Kanallar", value: `\`${formatStat(channelCount)}\``, inline: true },
                { name: "💬 Toplam Mesaj", value: `\`${formatStat(totalMessages)}\``, inline: true },
                { name: "📌 Facebrowser Post", value: `\`${formatStat(totalPosts)}\``, inline: true },
                { name: "👍 Toplam Tepki", value: `\`${formatStat(totalReactions)}\``, inline: true },
                { name: "📅 Kuruluş Tarihi", value: `<t:${createdTimestamp}:D> (<t:${createdTimestamp}:R>)`, inline: false }
            ],
            footer: { text: "Facebrowser Bot • Sunucu Özeti" },
            timestamp: new Date().toISOString()
        };

        await interaction.reply({ embeds: [embed] });
        return;
    }

    if (interaction.commandName === "oylama") {
        const question = interaction.options.getString("soru", true).trim().slice(0, 300);
        const optionKeys = ["secenek1", "secenek2", "secenek3", "secenek4"];
        const answers = optionKeys
            .map(key => interaction.options.getString(key))
            .filter(Boolean)
            .map(text => ({ text: text.trim().slice(0, 55) }));

        const duration = interaction.options.getInteger("sure") || 24;
        const allowMultiselect = interaction.options.getBoolean("coklu") || false;

        try {
            await interaction.reply({
                poll: {
                    question: { text: question },
                    answers,
                    duration,
                    allowMultiselect
                }
            });
        } catch (error) {
            console.error("Oylama oluşturulamadı:", error);
            await interaction.reply({
                content: "Oylama başlatılamadı. Botun bu kanalda anket oluşturma izni olduğundan emin ol."
            });
        }
        return;
    }

    if (interaction.commandName === "komutlar") {
        const commandListText = SLASH_COMMANDS
            .map(cmd => `**\`/${cmd.name}\`**\n╰ ${cmd.description}`)
            .join("\n\n");

        const embed = {
            color: 0xE11D48,
            author: {
                name: client.user.username,
                iconURL: client.user.displayAvatarURL({ size: 128 })
            },
            title: "📌 Komutlar",
            description: commandListText,
            thumbnail: {
                url: client.user.displayAvatarURL({ size: 256 })
            },
            footer: { text: `Facebrowser Bot • ${SLASH_COMMANDS.length} aktif komut` },
            timestamp: new Date().toISOString()
        };

        await interaction.reply({ embeds: [embed] });
    }
});

// Verilen ve alınan tepkileri takip et.
client.on("messageReactionAdd", async (reaction, user) => {
    try {
        if (user.bot) return;
        if (reaction.partial) await reaction.fetch();
        if (reaction.message.partial) await reaction.message.fetch();

        const message = reaction.message;
        if (!message.guild || !message.author || message.author.bot) return;

        changeStat(message.guild.id, user.id, "reactionsGiven", 1);
        changeStat(message.guild.id, message.author.id, "reactionsReceived", 1);
    } catch (error) {
        console.error("Tepki istatistiği kaydedilemedi:", error);
    }
});

client.on("messageReactionRemove", async (reaction, user) => {
    try {
        if (user.bot) return;
        if (reaction.partial) await reaction.fetch();
        if (reaction.message.partial) await reaction.message.fetch();

        const message = reaction.message;
        if (!message.guild || !message.author || message.author.bot) return;

        changeStat(message.guild.id, user.id, "reactionsGiven", -1);
        changeStat(message.guild.id, message.author.id, "reactionsReceived", -1);
    } catch (error) {
        console.error("Tepki kaldırma istatistiği güncellenemedi:", error);
    }
});

// ==========================================
// BOT HAZIR
// ==========================================

client.once("ready", async () => {

    console.log(
        `Bot aktif! ${client.user.tag}`
    );

    console.log(
        `Gemini modeli: ${GEMINI_MODEL}`
    );

    console.log(
        `Genel sohbet: ${GENERAL_CHAT_ENABLED ? "AÇIK" : "KAPALI"}`
    );

    console.log(
        `Post kanalı: ${TARGET_CHANNEL_ID || "Ayarlanmamış"}`
    );

    console.log(
        `İstatistik depolama: ${useSupabase ? "Supabase" : "Yerel JSON"}`
    );

    await loadStatsFromSupabase();
    await registerCommands();

});

// ==========================================
// MESAJ SİSTEMİ
// ==========================================

client.on("messageCreate", async (message) => {

    if (message.author.bot) return;
    if (!message.guild) return;

    try {

        // Önce post kuralını kontrol et.

        const postRulePassed =
            await checkPostRule(message);

        if (!postRulePassed) return;

        // Mesaj ve kanal link istatistiklerini kaydet.
        changeStat(message.guild.id, message.author.id, "messages", 1);

        if (TARGET_CHANNEL_ID && message.channel.id === TARGET_CHANNEL_ID) {
            const urls = message.content.match(/https?:\/\/[^\s<>]+/gi) || [];
            if (urls.length) {
                changeStat(message.guild.id, message.author.id, "links", urls.length);
            }

            try {
                await message.react("👍");
            } catch (error) {
                console.error("Otomatik tepki bırakılamadı:", error);
            }
        }

        const isMentioned =
            message.mentions.has(client.user);

        // ======================================
        // BOT ETİKETLENİRSE
        // ======================================

        if (isMentioned) {

            const userPrompt =
                message.content
                    .replace(
                        new RegExp(
                            `<@!?${client.user.id}>`,
                            "g"
                        ),
                        ""
                    )
                    .trim();

            if (!userPrompt) {

                await message.reply({

                    content: "Buradayım kanka, söyle 👀",

                    allowedMentions: {
                        repliedUser: false
                    }

                });

                return;
            }

            await message.channel.sendTyping();

            const answer =
                await generateAIResponse(
                    message.channel,
                    message
                );

            await message.reply({

                content:
                    answer ||
                    "Şu an ücretsiz AI kotasına veya bağlantısına ulaşamıyorum. Biraz sonra tekrar deneyelim.",

                allowedMentions: {
                    repliedUser: false
                }

            });

            return;
        }

        // ======================================
        // GENEL SOHBET
        // ======================================

        if (!GENERAL_CHAT_ENABLED) return;

        // Thread kanallarında otomatik konuşma yok.
        if (message.channel.isThread?.()) return;

        // Botun kanalda yazma izni olmalı.
        if (
            !canBotSpeakInChannel(
                message.channel,
                message.guild
            )
        ) {
            return;
        }

        // Konuşmaya katılmalı mı?
        if (!shouldJoinConversation(message)) return;

        // Spam koruması.
        if (isOnCooldown(message)) return;

        markReply(message);

        await message.channel.sendTyping();

        const answer =
            await generateAIResponse(
                message.channel,
                message
            );

        if (answer) {

            await message.reply({

                content: answer,

                allowedMentions: {
                    repliedUser: false
                }

            });

        }

    } catch (error) {

        console.error(
            "messageCreate hatası:",
            error
        );

    }

});

// ==========================================
// BOTU BAŞLAT
// ==========================================

if (!DISCORD_TOKEN) {

    throw new Error(
        "DISCORD_TOKEN Render Environment içinde tanımlı değil."
    );

}

client.login(DISCORD_TOKEN);
