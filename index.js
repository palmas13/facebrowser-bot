const { Client, GatewayIntentBits, Partials } = require("discord.js");
const http = require("http");

const PORT = process.env.PORT || 3000;
const TARGET_CHANNEL_ID = process.env.CHANNEL_ID;

http.createServer((req, res) => {
    res.writeHead(200, {
        "Content-Type": "text/plain; charset=utf-8"
    });
    res.end("Facebrowser AI Bot aktif!\n");
}).listen(PORT, () => {
    console.log("HTTP sunucusu " + PORT + " portunda dinlemede.");
});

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

const SYSTEM_PROMPT = [
    "Sen Facebrowser'in Discord uzerindeki yapay zeka asistanisin.",
    "GTA World Turkiye evreninde yasayan, samimi ve dogal konusan bir Discord kullanicisi gibi davran.",
    "Turkce konus.",
    "Kisa ve dogal cevaplar ver.",
    "Genellikle 1-3 cumle yeterli.",
    "Kullanici selam verirse selam ver.",
    "Sohbet ediyorsa sohbet et.",
    "Saka yapiyorsa karsilik ver.",
    "Soru soruyorsa dogrudan cevap ver.",
    "Musteri hizmetleri botu gibi konusma.",
    "Asla 'Sonra tekrar dene', 'Daha sonra tekrar deneyin', 'Su anda yardimci olamiyorum', 'Isteginizi anlayamadim' gibi cevaplar verme.",
    "Kullanici normal bir sohbet mesaji gonderdiginde onu gecistirme.",
    "Kendini OpenAI, ChatGPT veya Groq olarak tanitma.",
    "Sen Facebrowser'in kendi AI asistanisin.",
    "Facebrowser, GTA World evrenindeki sosyal medya platformudur.",
    "Bilmedigin GTA World bilgilerini kesin gercek gibi uydurma."
].join("\n");

client.once("ready", () => {
    console.log("Bot aktif! " + client.user.tag + " olarak giris yapildi.");
});

async function generateAIResponse(channel, username, userPrompt) {
    try {
        const fetchedMessages = await channel.messages.fetch({
            limit: 10
        });

        const conversation = Array.from(fetchedMessages.values())
            .reverse()
            .filter(msg => msg.content.trim())
            .filter(msg => msg.id !== channel.lastMessageId)
            .map(msg => {
                if (msg.author.id === client.user.id) {
                    return {
                        role: "assistant",
                        content: msg.content
                    };
                }

                return {
                    role: "user",
                    content: msg.author.username + ": " + msg.content
                };
            });

        const messages = [
            {
                role: "system",
                content: SYSTEM_PROMPT
            },
            ...conversation,
            {
                role: "user",
                content: username + ": " + userPrompt
            }
        ];

        console.log("Groq istegi gonderiliyor...");

        const response = await fetch(
            "https://api.groq.com/openai/v1/chat/completions",
            {
                method: "POST",
                headers: {
                    "Authorization": "Bearer " + process.env.GROQ_API_KEY,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    model: "llama-3.1-8b-instant",
                    messages: messages,
                    temperature: 0.8,
                    max_tokens: 200
                })
            }
        );

        const rawText = await response.text();

        let data;

        try {
            data = JSON.parse(rawText);
        } catch (error) {
            console.error("Groq JSON olmayan cevap verdi:");
            console.error(rawText);
            return "Su an cevap veremiyorum.";
        }

        if (!response.ok) {
            console.error("GROQ API HATASI");
            console.error("Status:", response.status);
            console.error(JSON.stringify(data, null, 2));
            return "Su an cevap veremiyorum.";
        }

        const answer = data.choices?.[0]?.message?.content?.trim();

        if (!answer) {
            console.error("Groq bos cevap verdi:");
            console.error(JSON.stringify(data, null, 2));
            return "Bir an sustum. Tekrar soylesene.";
        }

        console.log("AI cevabi:", answer);

        return answer;

    } catch (error) {
        console.error("Groq baglanti hatasi:", error);
        return "Su an cevap veremiyorum.";
    }
}

client.on("messageCreate", async (message) => {
    if (message.author.bot) return;

    if (message.mentions.has(client.user)) {
        try {
            await message.channel.sendTyping();

            const userPrompt = message.content
                .replace(
                    new RegExp("<@!?" + client.user.id + ">", "g"),
                    ""
                )
                .trim();

            if (!userPrompt) {
                const responses = [
                    "Efendim? 👀",
                    "Buradayim, soyle.",
                    "Ne oldu? :D",
                    "Dinliyorum.",
                    "Buyur, ne var?"
                ];

                await message.reply(
                    responses[Math.floor(Math.random() * responses.length)]
                );

                return;
            }

            const aiResponse = await generateAIResponse(
                message.channel,
                message.author.username,
                userPrompt
            );

            await message.reply({
                content: aiResponse,
                allowedMentions: {
                    repliedUser: false
                }
            });

        } catch (error) {
            console.error("Mention cevaplama hatasi:", error);
        }

        return;
    }

    if (
        !TARGET_CHANNEL_ID ||
        message.channel.id !== TARGET_CHANNEL_ID
    ) {
        return;
    }

    try {
        const messages = await message.channel.messages.fetch({
            limit: 11
        });

        const recentMessages = Array.from(messages.values())
            .filter(msg => msg.id !== message.id)
            .slice(0, 10);

        let hasReactedToAll = true;

        for (const targetMsg of recentMessages) {
            if (targetMsg.author.id === message.author.id) {
                continue;
            }

            let userReacted = false;

            for (const reaction of targetMsg.reactions.cache.values()) {
                try {
                    const users = await reaction.users.fetch();

                    if (users.has(message.author.id)) {
                        userReacted = true;
                        break;
                    }
                } catch (error) {
                    console.error("Reaction kontrol hatasi:", error);
                }
            }

            if (!userReacted) {
                hasReactedToAll = false;
                break;
            }
        }

        if (!hasReactedToAll) {
            try {
                await message.delete();
            } catch (error) {
                console.error("Mesaj silinemedi:", error);
            }

            try {
                await message.author.send(
                    "❌ Facebrowser Kurali\n\n" +
                    "Paylastigin post silindi!\n" +
                    "Kendi postunu atmadan once <#" +
                    TARGET_CHANNEL_ID +
                    "> kanalindaki son 10 mesaja tepki vermelisin."
                );
            } catch (error) {
                console.log(
                    message.author.tag +
                    " kullanicisina DM gonderilemedi."
                );
            }

            return;
        }

        console.log(
            "✓ " + message.author.tag + " post atti."
        );

    } catch (error) {
        console.error(
            "Post kanali kontrol hatasi:",
            error
        );
    }
});

// GROQ MODEL KONTROLÜ
async function checkModels() {
    try {
        console.log("Groq modelleri kontrol ediliyor...");

        const response = await fetch(
            "https://api.groq.com/openai/v1/models",
            {
                method: "GET",
                headers: {
                    "Authorization": "Bearer " + process.env.GROQ_API_KEY
                }
            }
        );

        const data = await response.json();

        if (!response.ok) {
            console.error("Model listesi alınamadı:", data);
            return;
        }

        console.log("========== GROQ MODEL LISTESI ==========");

        for (const model of data.data || []) {
            console.log("MODEL:", model.id);
        }

        console.log("========================================");

    } catch (error) {
        console.error("Model kontrol hatası:", error);
    }
}

// Botu başlat
checkModels();

client.login(process.env.DISCORD_TOKEN);
