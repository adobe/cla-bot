#!/bin/sh
echo "pwd: $(pwd)"
rm -rf dist
mkdir dist
ACTION="$1"
if [ -z "${ACTION}" ]
then
    echo "Missing action name as first parameter to script, exiting"
    exit 1
fi
if ! [[ "$ACTION" =~ ^(checker|lookup|setgithubcheck|signwebhook|receiver)$ ]]
then
    echo "Action name must be one of 'checker', 'lookup', 'setgithubcheck', 'signwebhook' or 'receiver', exiting"
    exit 2
fi
ENV="$2"
if [ -z "${ENV}" ]
then
    ENV="stage"
fi

# set up action names based on environment
ACTION_NAME="cla-${ACTION}"
if [[ "$ENV" = "stage" ]]
then
    ACTION_NAME="cla-${ACTION}-stage"
elif [[ "$ENV" = "production" ]]
then
    ACTION_NAME="cla-${ACTION}"
fi
echo "Environment assumed to be ${ENV} and deployed action name will be ${ACTION_NAME}"

WSK="wsk"
if [ -e wsk ]
then
    WSK="./wsk"
fi
echo "wsk binary used is ${WSK}"

# get files for deployed action ready
pushd $ACTION
npm install
popd
cp -r "${ACTION}/${ACTION}.js" "${ACTION}/node_modules" "${ACTION}/package.json" dist/.
# replace having the action load utils from the root of repo dir and instead use
# flat directory structure of the deployed action
sed -i.bak 's/\.\.\/utils\.js/\.\/utils\.js/' "dist/${ACTION}.js"
cp utils.js dist/.
# set the correct action name which may differ based on $ENV
if [[ $ENV = "stage" ]]
then
    echo "Setting action names to -stage in utils.js..."
    sed -i.bak "s/\(cla-[a-z]*\)/\1-stage/" dist/utils.js
fi
rm dist/*.bak

# build config.json from env vars; the receiver reads no config so it gets an empty one
if [ "${ACTION}" = "receiver" ]
then
    echo '{}' > dist/config.json
else
    # bail if anything is missing so we don't deploy a half-empty config
    missing=""
    for v in SIGN_REFRESH_TOKEN SIGN_CLIENT_ID SIGN_CLIENT_SECRET APP_KEY_GITHUB APP_ID_GITHUB
    do
        eval "val=\$${v}"
        if [ -z "${val}" ]
        then
            missing="${missing} ${v}"
        fi
    done
    if [ -n "${missing}" ]
    then
        echo "Missing required env vars for ${ACTION_NAME} config:${missing}"
        exit 3
    fi
    jq -n \
      --arg signRefreshToken "${SIGN_REFRESH_TOKEN}" \
      --arg signClientID     "${SIGN_CLIENT_ID}" \
      --arg signClientSecret "${SIGN_CLIENT_SECRET}" \
      --arg githubKey        "${APP_KEY_GITHUB}" \
      --arg githubAppId      "${APP_ID_GITHUB}" \
      '{signRefreshToken:$signRefreshToken, signClientID:$signClientID, signClientSecret:$signClientSecret, githubKey:$githubKey, githubAppId:$githubAppId}' \
      > dist/config.json
fi

pushd dist
echo "dist/ content listing:"
ls -al
echo "Zipping dist/..."
zip -q -r "${ACTION}.zip" "${ACTION}.js" utils.js config.json package.json node_modules
popd
echo "Deploying ${ACTION_NAME}..."
if [ -e ~/.wskprops ]
then
    $WSK action update "${ACTION_NAME}" --kind nodejs:18 "dist/${ACTION}.zip" --web true
else
    echo "Setting runtime host and auth properties..."
    $WSK property set --apihost adobeioruntime.net --auth "${ADOBE_RUNTIME_AUTH}"
    $WSK action update "${ACTION_NAME}" --kind nodejs:18 "dist/${ACTION}.zip" --web true --apihost adobeioruntime.net --auth "${ADOBE_RUNTIME_AUTH}"
fi
echo "🌈✅"
