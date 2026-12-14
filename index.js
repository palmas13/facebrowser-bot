const {
    Client,
    GatewayIntentBits,
    Partials,
    PermissionFlagsBits,
    MessageFlags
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
        console.error("Yerel istatistik dosyası okunamadı:", error);
        userStats = {};
    }
}

function saveLocalStats() {
    try {
        fs.writeFileSync(STATS_FILE, JSON.stringify(userStats, null, 2));
    } catch (error) {
        console.error("Yerel istatistikler kaydedilemedi:", error);
    }
}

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

async function loadStatsFromSupabase() {
    if (!useSupabase) {
        loadLocalStats();
        return;
    }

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
        console.log(`Supabase'den ${rows.length} kullanıcı istatistiği yüklendi.`);
    } catch (error) {
        console.error("Supabase istatistikleri yüklenemedi, yerel yedeğe geçiliyor:", error);
        loadLocalStats();
    }
}

async function flushStatsToSupabase(keysToFlush) {
    if (!keysToFlush.length) return;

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

    if (!useSupabase) {
        saveLocalStats();
        return;
    }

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
        saveLocalStats();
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

        const geminiUrl = `[https://generativelanguage.googleapis.com/v1beta/models/$](https://generativelanguage.googleapis.com/v1beta/models/$){encodeURIComponent(GEMINI_MODEL)}:generateContent`;

        const response = await fetchWithRetry(

            geminiUrl,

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

                        /*
                         * Bu mesajın reaksiyonları Discord tarafından
                         * kontrol edilemiyorsa bu mesajı değerlendirmeye
                         * katmıyoruz.
                         */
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

        // Kontrol sisteminde genel bir hata olursa
        // kullanıcının mesajını silme.
        return true;
    }
}

// ==========================================
// /İSTATİSTİK KOMUTU VE İSTATİSTİK OLAYLARI
// ==========================================

async function registerStatsCommand() {
    for (const guild of client.guilds.cache.values()) {
        try {
            const commands = await guild.commands.fetch();
            const existing = commands.find(command => command.name === "istatistik");
            const commandData = {
                name: "istatistik",
                description: "Kişisel Facebrowser istatistiklerini gösterir."
            };

            if (existing) {
                await existing.edit(commandData);
            } else {
                await guild.commands.create(commandData);
            }
        } catch (error) {
            console.error(`${guild.name} sunucusunda /istatistik kaydedilemedi:`, error);
        }
    }
}

function buildStatsEmbed(interaction, stats) {
    const displayName = interaction.member?.displayName || interaction.user.username;

    return {
        color: 0x3B82F6,
        author: {
            name: `${displayName} • Kişisel İstatistik Paneli`,
            iconURL: interaction.user.displayAvatarURL({ size: 128 })
        },
        title: "📊 Facebrowser Kişisel İstatistiklerin",
        description: `${interaction.user} için güncel aktivite özeti`,
        thumbnail: {
            url: interaction.user.displayAvatarURL({ size: 256 })
        },
        fields: [
            {
                name: "💬 Toplam Mesaj",
                value: `\`${formatStat(stats.messages)}\``,
                inline: true
            },
            {
                name: "📌 Facebrowser Post",
                value: `\`${formatStat(stats.links)}\``,
                inline: true
            },
            {
                name: "\u200B",
                value: "\u200B",
                inline: true
            },
            {
                name: "❤️ Alınan Tepki",
                value: `\`${formatStat(stats.reactionsReceived)}\``,
                inline: true
            },
            {
                name: "👍 Verilen Tepki",
                value: `\`${formatStat(stats.reactionsGiven)}\``,
                inline: true
            },
            {
                name: "\u200B",
                value: "\u200B",
                inline: true
            }
        ],
        footer: {
            text: "Facebrowser Bot • İstatistikler takip başladığından itibaren tutulur."
        },
        timestamp: new Date().toISOString()
    };
}

client.on("interactionCreate", async interaction => {
    if (!interaction.isChatInputCommand()) return;
    if (interaction.commandName !== "istatistik") return;

    const stats = getUserStats(interaction.guildId, interaction.user.id);
    const embed = buildStatsEmbed(interaction, stats);

    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
});

// Kullanıcı mesajlarına ait istatistikleri kaydet.
client.on("messageCreate", message => {
    if (!message.guild || message.author.bot) return;

    changeStat(message.guild.id, message.author.id, "messages", 1);

    if (TARGET_CHANNEL_ID && message.channel.id === TARGET_CHANNEL_ID) {
        const urls = message.content.match(/https?:\/\/[^\s<>]+/gi) || [];
        if (urls.length) {
            changeStat(message.guild.id, message.author.id, "links", urls.length);
        }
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
    await registerStatsCommand();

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

        // Facebrowser-post kanalındaki her geçerli kullanıcı mesajına otomatik 👍 bırak.
        if (message.channel.id === TARGET_CHANNEL_ID) {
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
