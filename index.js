```js
const { Client, GatewayIntentBits, Partials } = require('discord.js');
const http = require('http');

const PORT = process.env.PORT || 3000;

http.createServer((req, res) => {
    res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8'
    });

    res.end('Facebrowser AI Bot aktif!\n');
}).listen(PORT, () => {
    console.log(`HTTP sunucusu ${PORT} portunda dinlemede.`);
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

const TARGET_CHANNEL_ID = process.env.CHANNEL_ID;

const SYSTEM_PROMPT = `
Sen Facebrowser'ın Discord üzerindeki yapay zekâ asistanısın.

GTA World Türkiye evreninde yaşayan, samimi ve doğal konuşan bir Discord kullanıcısı gibi davran.

Türkçe konuş.
Kısa ve doğal cevaplar ver.
Genellikle 1-3 cümle yeterli.
Kullanıcı selam verirse selam ver.
Sohbet ediyorsa sohbet et.
Şaka yapıyorsa karşılık ver.
Soru soruyorsa doğrudan cevap ver.

Asla müşteri hizmetleri botu gibi konuşma.

Şunları söyleme:
- Sonra tekrar dene.
- Daha sonra tekrar deneyin.
- Şu anda yardımcı olamıyorum.
- İsteğinizi anlayamadım.
- Size nasıl yardımcı olabilirim?
- Bir sistem hatası oluştu.
- Şu anda kullanılamıyor.

Kullanıcı normal bir sohbet mesajı gönderdiğinde onu reddetme veya geçiştirme.

Kendini OpenAI, ChatGPT veya Groq olarak tanıtma.

Facebrowser hakkında bilmediğin şeyleri uydurma.

Örnek:

Kullanıcı: naber
Sen: İyi ya, Facebrowser'da takılıyorum. Sende ne var ne yok?

Kullanıcı: sıkıldım
Sen: Los Santos'ta sıkılmak zor iş. Bir yerlere git, kesin başına saçma bir olay gelir. :D

Kullanıcı: sen bot musun
Sen: Botum tabii ama en azından muhabbetim var. :D
`;

client.once('ready', () => {
    console.log(`Bot aktif! ${client.user.tag} olarak giriş yapıldı.`);
});

async function generateAIResponse(channel, username, userPrompt) {
    try {
        const fetchedMessages = await channel.messages.fetch({
            limit: 10
        });

        const conversation = Array
            .from(fetchedMessages.values())
            .reverse()
            .filter(msg => msg.content.trim())
            .filter(msg => msg.id !== channel.lastMessageId)
            .map(msg => {
                if (msg.author.id === client.user.id) {
                    return {
                        role: 'assistant',
                        content: msg.content
                    };
                }

                return {
                    role: 'user',
                    content: `${msg.author.username}: ${msg.content}`
                };
            });

        const messages = [
            {
                role: 'system',
                content: SYSTEM_PROMPT
            },
            ...conversation,
            {
                role: 'user',
                content: `${username}: ${userPrompt}`
            }
        ];

        console.log(`AI isteği gönderiliyor: ${username}: ${userPrompt}`);

        const response = await fetch(
            'https://api.groq.com/openai/v1/chat/completions',
            {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${process.env.GROQ_API_KEY}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    model: 'llama-3.1-8b-instant',
                    messages,
                    temperature: 0.8,
                    max_tokens: 200
                })
            }
        );

        const rawText = await response.text();

        let data;

        try {
            data = JSON.parse(rawText);
        } catch {
            console.error('Groq geçersiz cevap döndürdü:');
            console.error(rawText);

            return 'Şu an cevap veremiyorum. 😵';
        }

        if (!response.ok) {
            console.error('================================');
            console.error('GROQ API HATASI');
            console.error('Status:', response.status);
            console.error('Hata:', JSON.stringify(data, null, 2));
            console.error('================================');

            return 'Şu an cevap veremiyorum. 😵';
        }

        const answer = data.choices?.[0]?.message?.content?.trim();

        if (!answer) {
            console.error('Groq cevap döndürdü ama content boş:');
            console.error(JSON.stringify(data, null, 2));

            return 'Bir an sustum. Tekrar söylesene. 😶';
        }

        console.log(`AI cevabı: ${answer}`);

        return answer;

    } catch (error) {
        console.error('Groq bağlantı hatası:', error);

        return 'Şu an cevap veremiyorum. 😵';
    }
}

client.on('messageCreate', async (message) => {
    if (message.author.bot) return;

    if (message.mentions.has(client.user)) {
        try {
            await message.channel.sendTyping();

            const userPrompt = message.content
                .replace(
                    new RegExp(`<@!?${client.user.id}>`, 'g'),
                    ''
                )
                .trim();

            if (!userPrompt) {
                const responses = [
                    'Efendim? 👀',
                    'Buradayım, söyle.',
                    'Ne oldu? :D',
                    'Dinliyorum.',
                    'Buyur, ne var?'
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
            console.error('Mention cevaplama hatası:', error);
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

        const recentMessages = Array
            .from(messages.values())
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
                    console.error('Reaction kontrol hatası:', error);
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
                console.error('Mesaj silinemedi:', error);
            }

            try {
                await message.author.send(
                    `❌ **Facebrowser Kuralı**\n\n` +
                    `Paylaştığın post silindi!\n` +
                    `Kendi postunu atmadan önce <#${TARGET_CHANNEL_ID}> ` +
                    `kanalındaki son 10 mesaja tepki vermelisin.`
                );
            } catch (error) {
                console.log(
                    `${message.author.tag} kullanıcısına DM gönderilemedi.`
                );
            }

            return;
        }

        console.log(
            `✓ ${message.author.tag} post attı.`
        );

    } catch (error) {
        console.error(
            'Post kanalı kontrol hatası:',
            error
        );
    }
});

client.login(process.env.DISCORD_TOKEN);
```
