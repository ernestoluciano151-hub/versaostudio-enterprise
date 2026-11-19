-- 2FA por versão do BETTER_AUTH_SECRET (deploy/rotate-auth-secret.sh status). Só contagens.
-- Agrupa pela versão e só depois monta o texto: «GROUP BY 1» sobre a frase inteira incluía o
-- count(*) e o Postgres recusava (visto no ensaio de 19/11).
SELECT 'versão ' || version || ': ' || count(*) || ' 2FA'
FROM (SELECT CASE WHEN secret LIKE '$ba$%' THEN split_part(secret, '$', 3) ELSE 'sem versão' END AS version
      FROM "TwoFactor") t
GROUP BY version ORDER BY version;
