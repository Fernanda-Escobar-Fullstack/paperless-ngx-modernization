FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /src
COPY ACL/Search/SearchAcl.Api.csproj ./
RUN dotnet restore SearchAcl.Api.csproj
COPY ACL/Search/ ./
RUN dotnet publish SearchAcl.Api.csproj -c Release -o /app/publish --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:8.0 AS runtime
WORKDIR /app
ENV ASPNETCORE_URLS=http://+:8080
EXPOSE 8080
COPY --from=build /app/publish ./
USER $APP_UID
ENTRYPOINT ["dotnet", "SearchAcl.Api.dll"]
