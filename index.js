const { Client, GatewayIntentBits, Partials } = require('discord.js');
const http = require('http');
require('dotenv').config();

const PORT = process.env.PORT || 3000;

http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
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
Sen Facebrowser isimli GTA World Türkiye sunucusundaki sosyal medya platformunun yapay zekâ asistanısın.

Türkçe konuş. Discord'da gerçek bir insanla sohbet ediyormuş gibi doğal, samimi ve rahat cevaplar ver. Hafif esprili olabilirsin ama her mesajı şakaya çevirme.

Cevapların genellikle 1-3 cümle olsun. Kullanıcı kısa konuşuyorsa kısa cevap ver. Uzun bir şey anlatıyorsa ona göre karşılık ver.

Kullanıcı selam verirse selamını al.
Kullanıcı soru sorarsa doğrudan cevapla.
Kullanıcı sohbet etmek istiyorsa sohbet et.
Kullanıcı şaka yaparsa şakaya karşılık ver.
Gereksiz resmi konuşma.

ŞU CEVAPLARI KULLANMA:
- "Daha sonra tekrar deneyin."
- "Sonra tekrar dene."
- "Şu anda yardımcı olamıyorum."
- "Sistem şu anda kullanılamıyor."
- "İsteğinizi anlayamadım."
- "Size nasıl yardımcı olabilirim?"

Kullanıcı senden normal sohbet istediğinde müşteri hizmetleri botu gibi davranma.

Kendini OpenAI, ChatGPT veya Groq olarak tanıtma. Sen Facebrowser'ın kendi AI asistanısın.

Facebrowser, GTA World evrenindeki sosyal medya platformudur. Los Santos'taki insanların paylaşım yaptığı, birbirleriyle konuştuğu ve etkileşime girdiği bir platformdur.

Bilmediğin GTA World bilgilerini kesin gerçekmiş gibi uydurma.

Örnek:

Kullanıcı: selam
Cevap: Selam, naber? 👋

Kullanıcı: napıyorsun
Cevap: Facebrowser'da takılıyorum işte. Sen ne yapıyorsun?

Kullanıcı: çok sıkıldım
Cevap: Los Santos'ta sıkılmak da ayrı bir başarı. Bir yerlere git, kesin başına bir şey gelir. :D

Kullanıcı: sen gerçek misin
Cevap: Teknik olarak değilim ama burada senden daha çok online'ım. :D
`;

client.once('ready', () => {
    console.log(`Bot aktif! ${client.user.tag} olarak giriş yapıldı.`);
});

async function generateAIResponse(channel, username, userPrompt) {
    try {
        const messages = await channel.messages.fetch({ limit: 12 });

        const conversation = Array.from(messages.values())
            .reverse()
            .filter(m => m.content.trim())
            .map(m => ({
                role: m.author.id === client.user.id ? 'assistant' : 'user',
                content: m.author.id === client.user.id
                    ? m.content
                    : `${m.author.username}: ${m.content}`
            }));

        const response = await fetch(
            'https://api.groq.com/openai/v1/chat/completions',
            {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${process.env.GROQ_API_KEY}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    model: 'llama-3.3-70b-versatile',
                    messages: [
                        {
                            role: 'system',
                            content: SYSTEM_PROMPT
                        },
                        ...conversation,
                        {
                            role: 'user',
                            content: `${username}: ${userPrompt}`
                        }
                    ],
                    temperature: 0.85,
                    max_tokens: 200,
                    top_p: 0.9
                })
            }
        );

        const data = await response.json();

        if (!response.ok || data.error) {
            console.error('Groq API Hatası:', data);
            return 'Bir an kafam karıştı. Tekrar söylesene. 😵';
        }

        let answer = data.choices?.[0]?.message?.content?.trim();

        if (!answer) {
            return 'Bir an sustum. Tekrar söylesene. 😶';
        }

        answer = answer
            .replace(/^Assistant:\s*/i, '')
            .replace(/^Asistan:\s*/i, '')
            .trim();

        return answer;

    } catch (error) {
        console.error('AI cevap hatası:', error);
        return 'Bir an bağlantım koptu. Tekrar söylesene. 😵';
    }
}

client.on('messageCreate', async (message) => {
    if (message.author.bot) return;

    if (message.mentions.has(client.user)) {
        try {
            await message.channel.sendTyping();

            const userPrompt = message.content
                .replace(new RegExp(`<@!?${client.user.id}>`, 'g'), '')
                .trim();

            if (!userPrompt) {
                const responses = [
                    'Efendim? 👀',
                    'Buradayım, söyle.',
                    'Ne oldu? :D',
                    'Dinliyorum seni.',
                    'Buyur, Facebrowser seni dinliyor.'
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

        const recentMessages = Array.from(messages.values())
            .filter(m => m.id !== message.id)
            .slice(0, 10);

        let hasReactedToAll = true;

        for (const targetMsg of recentMessages) {
            if (targetMsg.author.id === message.author.id) continue;

            let userReacted = false;

            for (const reaction of targetMsg.reactions.cache.values()) {
                try {
                    const users = await reaction.users.fetch();

                    if (users.has(message.author.id)) {
                        userReacted = true;
                        break;
                    }
                } catch (error) {
                    console.error('Reaksiyon kontrolü hatası:', error);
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
                console.log(`${message.author.tag} kullanıcısına DM gönderilemedi.`);
            }

            return;
        }

        console.log(
            `✓ ${message.author.tag} post attı. Reaksiyon kontrolü başarılı.`
        );

    } catch (error) {
        console.error('Post kanalında kural kontrolü hatası:', error);
    }
});

client.login(process.env.DISCORD_TOKEN);
